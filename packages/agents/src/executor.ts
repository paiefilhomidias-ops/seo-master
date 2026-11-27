import { AgentTaskOutput, type AgentInfoDTO } from "@seo-master/contracts";
import type { AIProvider, StructuredResult } from "@seo-master/ai";
import type { AgentDefinition, ContextScope, TaskContext } from "./types";

/** Registro central de agentes. Módulos futuros registram novos agentes aqui. */
export class AgentRegistry {
  private readonly agents = new Map<string, AgentDefinition>();

  constructor(defs: AgentDefinition[] = []) {
    defs.forEach((d) => this.register(d));
  }

  register(def: AgentDefinition) {
    if (this.agents.has(def.slug)) throw new Error(`Agente duplicado: ${def.slug}`);
    this.agents.set(def.slug, def);
    return this;
  }

  get(slug: string) {
    return this.agents.get(slug);
  }

  require(slug: string) {
    const a = this.agents.get(slug);
    if (!a) throw new Error(`Agente desconhecido: ${slug}`);
    return a;
  }

  list() {
    return [...this.agents.values()];
  }

  info(): AgentInfoDTO[] {
    return this.list().map(({ slug, name, role, description, capabilities, limitations }) => ({
      slug,
      name,
      role,
      description,
      capabilities,
      limitations,
    }));
  }
}

/**
 * Remove do contexto tudo que o agente não está autorizado a ver.
 * Aplicado SEMPRE antes da execução — a montagem do contexto pelo Sigma não
 * pode, por engano, vazar informação para um agente.
 */
export function scopeContext(def: AgentDefinition, ctx: TaskContext): TaskContext {
  const has = (s: ContextScope) => def.contextScopes.includes(s);
  return {
    ...ctx,
    briefing: has("briefing") ? ctx.briefing : null,
    dependencyOutputs: has("dependency_outputs") ? ctx.dependencyOutputs : [],
    directives: has("project_directives") ? ctx.directives : [],
    agentMemory: has("agent_memory") ? ctx.agentMemory : [],
    sharedKnowledge: has("shared_knowledge") ? ctx.sharedKnowledge : [],
    files: has("project_files") ? ctx.files : [],
  };
}

const section = (title: string, body: string) => (body.trim() ? `<${title}>\n${body.trim()}\n</${title}>` : "");

export function renderTaskPrompt(ctx: TaskContext): string {
  const parts = [
    section("projeto", `Nome: ${ctx.projectName}\nObjetivo geral: ${ctx.objective}`),
    ctx.briefing ? section("briefing", JSON.stringify(ctx.briefing, null, 2)) : "",
    section("diretivas_do_projeto", ctx.directives.map((d) => `- [${d.kind}] ${d.content}`).join("\n")),
    section("conhecimento_compartilhado", ctx.sharedKnowledge.map((k) => `- ${k}`).join("\n")),
    section("licoes_anteriores", ctx.agentMemory.map((k) => `- ${k}`).join("\n")),
    section(
      "materiais_anexados",
      ctx.files.map((f) => `## ${f.name}\n${f.excerpt}`).join("\n\n"),
    ),
    section(
      "resultados_de_tarefas_anteriores",
      ctx.dependencyOutputs
        .map((d) => `## ${d.taskKey} — ${d.title} (${d.agentName})\nResumo: ${d.summary}\n\n${d.deliverable}`)
        .join("\n\n"),
    ),
    section(
      "sua_tarefa",
      `${ctx.task.key} — ${ctx.task.title}\n\nInstruções:\n${ctx.task.description}\n\nEntrega esperada:\n${ctx.task.expectedOutput}\n\nCritérios de qualidade:\n${ctx.task.qualityCriteria.map((c) => `- ${c}`).join("\n")}`,
    ),
    ctx.revision
      ? section(
          "revisao_solicitada",
          `Esta é a tentativa ${ctx.revision.attempt}. Resumo da versão anterior: ${ctx.revision.previousSummary}\n\nCorreções pedidas:\n${ctx.revision.feedback}\n\nRefaça a entrega completa aplicando as correções.`,
        )
      : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}

/** Executa uma tarefa com um agente: contexto mínimo, saída estruturada validada. */
export async function executeAgentTask(
  ai: AIProvider,
  def: AgentDefinition,
  ctx: TaskContext,
): Promise<StructuredResult<AgentTaskOutput>> {
  const scoped = scopeContext(def, ctx);
  return ai.generateStructured({
    purpose: `agents.task.${def.slug}`,
    system: `${def.instructions}\n\nVocê faz parte de uma equipe coordenada pelo Sigma Agent no SEO Master. Responda apenas com a entrega da sua tarefa.`,
    messages: [{ role: "user", content: renderTaskPrompt(scoped) }],
    schema: AgentTaskOutput,
    effort: def.effort,
    maxTokens: def.maxTokens,
  });
}
