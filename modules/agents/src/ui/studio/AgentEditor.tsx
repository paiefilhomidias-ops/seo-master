"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ActionMenu,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  ErrorState,
  Input,
  InlineAlert,
  LoadingState,
  Markdown,
  SegmentedControl,
  Select,
  Tabs,
  TabPanel,
  Textarea,
  cn,
  errorMessage,
} from "@seo-master/ui";
import { ArrowRight, Check, Copy, FileText, Plus, RotateCw, Sparkles, Trash2, X } from "@seo-master/ui/icons";
import { compileInstructions } from "@seo-master/agents/compile";
import type { CustomAgentConfig, StudioAgentDTO, TestRunDTO, ToolId } from "@seo-master/contracts";
import { AgentsNav, type LinkComp } from "../shared";
import { fileUrl, studioApi, studioKeys, useModels, useStudioAgent, useTools } from "./api";
import { StudioAvatar } from "./StudioHome";

/* ---------------- Campos reutilizáveis do editor ---------------- */

const Label = ({ children, hint }: { children: ReactNode; hint?: string }) => (
  <div className="mb-1.5">
    <div className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{children}</div>
    {hint && <div className="mt-0.5 text-xs text-fg-subtle">{hint}</div>}
  </div>
);

function TextField({ label, hint, value, onChange, rows, placeholder, max }: { label: string; hint?: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string; max?: number }) {
  return (
    <label className="block">
      <Label hint={hint}>{label}</Label>
      {rows ? (
        <Textarea rows={rows} value={value} maxLength={max} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="min-h-0" />
      ) : (
        <Input value={value} maxLength={max} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

/** Lista editável: um item por linha. */
function LinesField({ label, hint, items, onChange, placeholder }: { label: string; hint?: string; items: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState(items.join("\n"));
  const last = useRef(items.join("\n"));
  useEffect(() => {
    const joined = items.join("\n");
    if (joined !== last.current) {
      setText(joined);
      last.current = joined;
    }
  }, [items]);
  return (
    <label className="block">
      <Label hint={hint ?? "Um item por linha"}>{label}</Label>
      <Textarea
        rows={Math.min(8, Math.max(3, items.length + 1))}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          const next = e.target.value.split("\n").map((x) => x.trim()).filter(Boolean);
          last.current = next.join("\n");
          onChange(next);
        }}
        className="min-h-0"
      />
    </label>
  );
}

function Toggle({ label, description, checked, onChange, disabled }: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5", checked ? "border-brand-line bg-ink-800" : "border-line bg-ink-850", disabled && "cursor-not-allowed opacity-50")}>
      <input type="checkbox" className="mt-1 size-4 accent-brand" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block text-sm text-fg">{label}</span>
        {description && <span className="block text-xs text-fg-subtle">{description}</span>}
      </span>
    </label>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-4 border-b border-line pb-6 last:border-0">
    <h3 className="text-base font-semibold tracking-tight">{title}</h3>
    {children}
  </section>
);

type Draft = CustomAgentConfig;
type SetDraft = (fn: (d: Draft) => Draft) => void;

/* ---------------- Abas ---------------- */

function IdentityTab({ d, set }: { d: Draft; set: SetDraft }) {
  const id = d.identity;
  const up = (patch: Partial<Draft["identity"]>) => set((x) => ({ ...x, identity: { ...x.identity, ...patch } }));
  return (
    <div className="flex flex-col gap-6">
      <Section title="Identidade">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Nome" value={id.name} max={60} onChange={(v) => up({ name: v })} />
          <TextField label="Categoria" hint="Para organizar seus agentes" value={id.category} max={40} onChange={(v) => up({ category: v })} />
          <TextField label="Papel" value={id.role} max={140} onChange={(v) => up({ role: v })} />
          <TextField label="Especialidade" value={id.specialty} max={140} onChange={(v) => up({ specialty: v })} />
        </div>
        <TextField label="Descrição" rows={3} value={id.description} max={1200} onChange={(v) => up({ description: v })} />
      </Section>
      <Section title="Personalidade e comunicação">
        <TextField label="Personalidade" rows={2} value={id.personality} max={600} placeholder="Ex.: curioso, direto e encorajador" onChange={(v) => up({ personality: v })} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Tom de comunicação" value={id.tone} max={300} placeholder="Ex.: profissional e próximo" onChange={(v) => up({ tone: v })} />
          <TextField label="Estilo de escrita" value={id.writingStyle} max={300} placeholder="Ex.: frases curtas, voz ativa" onChange={(v) => up({ writingStyle: v })} />
        </div>
        <TextField label="Raciocínio e organização das respostas" rows={2} value={id.reasoningStyle} max={400} placeholder="Ex.: começa pelo diagnóstico, depois lista ações em ordem de impacto" onChange={(v) => up({ reasoningStyle: v })} />
        <div className="grid gap-4 sm:grid-cols-2">
          <LinesField label="Comportamentos desejados" items={id.desiredBehaviors} onChange={(v) => up({ desiredBehaviors: v })} />
          <LinesField label="Comportamentos proibidos" items={id.forbiddenBehaviors} onChange={(v) => up({ forbiddenBehaviors: v })} />
        </div>
      </Section>
    </div>
  );
}

function InstructionsTab({ agent, d, set }: { agent: StudioAgentDTO; d: Draft; set: SetDraft }) {
  const ins = d.instructions;
  const up = (patch: Partial<Draft["instructions"]>) => set((x) => ({ ...x, instructions: { ...x.instructions, ...patch } }));
  const [improving, setImproving] = useState(false);
  const [proposal, setProposal] = useState<{ instructions: Draft["instructions"]; changes: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const compiled = useMemo(() => compileInstructions(d), [d]);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-fg-muted">Estas instruções são compiladas no prompt que o agente recebe em tarefas, conversas, testes e workflows.</p>
        <Button
          variant="secondary"
          loading={improving}
          leftIcon={<Sparkles size={16} />}
          onClick={async () => {
            setImproving(true);
            setError(null);
            try {
              setProposal(await studioApi.improve(agent.id, d));
            } catch (e) {
              setError(errorMessage(e));
            } finally {
              setImproving(false);
            }
          }}
        >
          Melhorar com IA
        </Button>
      </div>
      {error && <InlineAlert>{error}</InlineAlert>}
      <Section title="Instruções principais">
        <TextField label="Como o agente deve trabalhar" rows={8} value={ins.main} max={12000} onChange={(v) => up({ main: v })} />
      </Section>
      <Section title="Estrutura">
        <div className="grid gap-4 sm:grid-cols-2">
          <LinesField label="Objetivos" items={ins.objectives} onChange={(v) => up({ objectives: v })} />
          <LinesField label="Responsabilidades" items={ins.responsibilities} onChange={(v) => up({ responsibilities: v })} />
          <LinesField label="Procedimentos" hint="Passos em ordem, um por linha" items={ins.procedures} onChange={(v) => up({ procedures: v })} />
          <LinesField label="Regras de comportamento" items={ins.rules} onChange={(v) => up({ rules: v })} />
          <LinesField label="Restrições" items={ins.restrictions} onChange={(v) => up({ restrictions: v })} />
          <LinesField label="Critérios de qualidade" items={ins.qualityCriteria} onChange={(v) => up({ qualityCriteria: v })} />
        </div>
        <LinesField label="Orientações específicas para tarefas" items={ins.taskGuidelines} onChange={(v) => up({ taskGuidelines: v })} />
      </Section>
      <Section title="Exemplos de entrada e saída">
        {ins.examples.map((ex, i) => (
          <Card key={i} padding="sm" className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs text-fg-subtle">
              Exemplo {i + 1}
              <Button variant="ghost" size="sm" leftIcon={<X size={14} />} onClick={() => up({ examples: ins.examples.filter((_, j) => j !== i) })}>Remover</Button>
            </div>
            <Textarea aria-label={`Entrada do exemplo ${i + 1}`} rows={2} value={ex.input} onChange={(e) => up({ examples: ins.examples.map((x, j) => (j === i ? { ...x, input: e.target.value } : x)) })} className="min-h-0" placeholder="Entrada" />
            <Textarea aria-label={`Saída do exemplo ${i + 1}`} rows={3} value={ex.output} onChange={(e) => up({ examples: ins.examples.map((x, j) => (j === i ? { ...x, output: e.target.value } : x)) })} className="min-h-0" placeholder="Saída esperada" />
          </Card>
        ))}
        {ins.examples.length < 8 && (
          <Button variant="ghost" size="sm" className="self-start" leftIcon={<Plus size={14} />} onClick={() => up({ examples: [...ins.examples, { input: "Exemplo de pedido", output: "Exemplo de resposta" }] })}>
            Adicionar exemplo
          </Button>
        )}
      </Section>
      <details className="rounded-md border border-line bg-ink-850">
        <summary className="cursor-pointer px-3 py-2.5 text-sm text-fg-muted">Ver o prompt final que o agente recebe</summary>
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap px-3 pb-3 font-mono text-xs text-fg-subtle">{compiled}</pre>
      </details>

      <Dialog
        open={Boolean(proposal)}
        onClose={() => setProposal(null)}
        title="Sugestão de melhoria"
        description="Revise antes de aplicar. Nada é salvo até você salvar o agente."
        className="w-[min(44rem,calc(100vw-2rem))]"
        footer={
          <>
            <Button variant="ghost" onClick={() => setProposal(null)}>Descartar</Button>
            <Button variant="primary" leftIcon={<Check size={16} />} onClick={() => { up(proposal!.instructions); setProposal(null); }}>Aplicar ao rascunho</Button>
          </>
        }
      >
        {proposal && (
          <div className="flex max-h-[55vh] flex-col gap-4 overflow-y-auto">
            <ul className="list-disc pl-5 text-sm text-fg-muted">{proposal.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
            <div>
              <Label>Instruções principais propostas</Label>
              <div className="rounded-md border border-line bg-ink-900 p-3"><Markdown>{proposal.instructions.main}</Markdown></div>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

function ModelTab({ d, set }: { d: Draft; set: SetDraft }) {
  const models = useModels();
  const list = models.data ?? [];
  const estimate = (id: string) => {
    const m = list.find((x) => x.id === id);
    if (!m) return "—";
    const usd = (3_000 / 1e6) * m.inputPerM + (1_500 / 1e6) * m.outputPerM;
    return `≈ ${Math.max(1, Math.ceil(usd * 100))} crédito(s) por execução típica`;
  };
  return (
    <div className="flex flex-col gap-6">
      <Section title="Modelo principal">
        <div className="grid gap-3 sm:grid-cols-2">
          {list.map((m) => {
            const selected = d.model.primary === m.id;
            return (
              <button
                key={m.id}
                type="button"
                disabled={!m.available && m.unavailableReason?.includes("não integrado") === true}
                onClick={() => set((x) => ({ ...x, model: { ...x.model, primary: m.id, fallback: x.model.fallback === m.id ? null : x.model.fallback } }))}
                aria-pressed={selected}
                className={cn("flex flex-col gap-1.5 rounded-lg border p-3 text-left focus-visible:focus-ring disabled:cursor-not-allowed disabled:opacity-50", selected ? "border-brand-line bg-ink-800" : "border-line bg-ink-850 hover:border-line-strong")}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium">{m.label}</span>
                  <Badge tone={m.available ? "success" : "outline"}>{m.available ? "Disponível" : "Indisponível"}</Badge>
                </span>
                <span className="text-xs text-fg-subtle">{m.provider}{m.longRunning ? " · cobrado em créditos do provedor (execução de minutos)" : m.inputPerM ? ` · US$ ${m.inputPerM}/${m.outputPerM} por milhão de tokens (entrada/saída)` : ""}</span>
                <span className="text-xs text-fg-muted">{m.strengths}</span>
                {m.capabilities.length > 0 && <span className="text-[11px] text-fg-subtle" data-testid="model-capabilities">Recursos: {m.capabilities.map((c) => MODEL_CAP[c] ?? c).join(", ")}</span>}
                <span className="text-xs text-fg-subtle">{m.available ? m.limitations : m.unavailableReason}</span>
                {m.available && <span className="text-xs text-fg-subtle">{estimate(m.id)}</span>}
              </button>
            );
          })}
        </div>
      </Section>
      <Section title="Modelo alternativo">
        <p className="text-sm text-fg-muted">Usado automaticamente se o principal falhar por indisponibilidade ou limite de uso.</p>
        <Select
          label="Modelo alternativo"
          placement="bottom"
          value={d.model.fallback ?? "none"}
          onChange={(v) => set((x) => ({ ...x, model: { ...x.model, fallback: v === "none" ? null : v } }))}
          options={[{ value: "none", label: "Nenhum" }, ...list.filter((m) => m.id !== d.model.primary && m.inputPerM).map((m) => ({ value: m.id, label: m.label, description: m.available ? undefined : m.unavailableReason ?? undefined, disabled: m.unavailableReason?.includes("não integrado") }))]}
          triggerClassName="border border-line"
        />
      </Section>
      <SegmentedControl
        label="Profundidade de raciocínio"
        value={d.model.effort}
        onChange={(v) => set((x) => ({ ...x, model: { ...x.model, effort: v } }))}
        options={[
          { value: "low", label: "Rápida", description: "Respostas ágeis e econômicas." },
          { value: "medium", label: "Equilibrada", description: "Bom equilíbrio para a maioria das tarefas." },
          { value: "high", label: "Profunda", description: "Mais reflexão; mais lenta e consome mais créditos." },
        ]}
      />
    </div>
  );
}

function ToolsTab({ d, set }: { d: Draft; set: SetDraft }) {
  const tools = useTools();
  const toggle = (id: ToolId, on: boolean) => set((x) => ({ ...x, tools: on ? [...new Set([...x.tools, id])] : x.tools.filter((t) => t !== id) }));
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">Cada ferramenta concede permissões específicas. O agente não acessa nada além do que estiver habilitado aqui e autorizado no projeto.</p>
      {(tools.data ?? []).map((t) => (
        <label key={t.id} className={cn("flex items-start gap-3 rounded-md border px-3 py-3", d.tools.includes(t.id) ? "border-brand-line bg-ink-800" : "border-line bg-ink-850", t.status === "planned" && "opacity-60")}>
          <input type="checkbox" aria-label={t.name} className="mt-1 size-4 accent-brand" checked={d.tools.includes(t.id)} disabled={t.status === "planned"} onChange={(e) => toggle(t.id, e.target.checked)} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2 text-sm text-fg">
              {t.name}
              {t.status === "planned" ? <Badge tone="outline">Em breve</Badge> : <Badge tone="success">Disponível</Badge>}
              {t.extraCredits && <span className="text-xs text-fg-subtle">· {t.extraCredits}</span>}
            </span>
            <span className="mt-0.5 block text-xs text-fg-subtle">{t.description}</span>
            <span className="mt-1 block text-xs text-fg-muted">Permissões: {t.permissions.join("; ")}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function MemoryTab({ agent, d, set, onRefresh }: { agent: StudioAgentDTO; d: Draft; set: SetDraft; onRefresh: () => void }) {
  const m = d.memory;
  const up = (patch: Partial<Draft["memory"]>) => set((x) => ({ ...x, memory: { ...x.memory, ...patch } }));
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploaded, setUploaded] = useState<{ id: string; name: string; readable: boolean }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const known = [...agent.knowledgeFiles, ...uploaded];
  return (
    <div className="flex flex-col gap-6">
      <Section title="Fontes de contexto">
        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle label="Memória individual do agente" description="Lições aprendidas nas revisões e pedidos do usuário" checked={m.agentMemory} onChange={(v) => up({ agentMemory: v })} />
          <Toggle label="Conhecimento compartilhado" description="Conhecimento do workspace (exige a ferramenta Conhecimento interno)" checked={m.sharedKnowledge} onChange={(v) => up({ sharedKnowledge: v })} />
          <Toggle label="Conhecimento do projeto" description="Briefing, decisões e restrições dos projetos autorizados" checked={m.projectKnowledge} onChange={(v) => up({ projectKnowledge: v })} />
          <Toggle label="Arquivos dos projetos" description="Textos anexados aos projetos (exige Leitura de arquivos)" checked={m.projectFiles} onChange={(v) => up({ projectFiles: v })} />
          <Toggle label="Histórico da conversa" description="Considerar as mensagens anteriores nas conversas individuais" checked={m.conversationHistory} onChange={(v) => up({ conversationHistory: v })} />
          <Toggle label="Bibliotecas do SEO Knowledge Studio" description="Disponível quando o Knowledge Studio for lançado" checked={false} disabled onChange={() => {}} />
        </div>
      </Section>
      <Section title="Arquivos de conhecimento do agente">
        <p className="text-sm text-fg-muted">Documentos de referência que o agente consulta sempre (exige a ferramenta Leitura de arquivos). Hoje são lidos arquivos de texto (.md, .txt, .csv, .json).</p>
        {error && <InlineAlert>{error}</InlineAlert>}
        <ul className="flex flex-col gap-1.5">
          {m.knowledgeFileIds.map((id) => {
            const f = known.find((x) => x.id === id);
            return (
              <li key={id} className="flex items-center justify-between gap-2 rounded-md border border-line bg-ink-850 px-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2"><FileText size={14} /> <span className="truncate">{f?.name ?? "arquivo"}</span> {f && !f.readable && <Badge tone="warning">não legível</Badge>}</span>
                <Button variant="ghost" size="sm" leftIcon={<X size={14} />} onClick={() => up({ knowledgeFileIds: m.knowledgeFileIds.filter((x) => x !== id) })}>Remover</Button>
              </li>
            );
          })}
        </ul>
        <Button variant="secondary" size="sm" className="self-start" leftIcon={<Plus size={14} />} disabled={m.knowledgeFileIds.length >= 20} onClick={() => fileRef.current?.click()}>Enviar arquivo</Button>
        <input
          ref={fileRef}
          type="file"
          hidden
          accept=".md,.txt,.csv,.json,text/*,application/json"
          data-testid="knowledge-input"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setError(null);
            try {
              const a = await studioApi.upload(file);
              setUploaded((u) => [...u, { id: a.id, name: a.name, readable: /text|json|csv|markdown/.test(a.mimeType) }]);
              up({ knowledgeFileIds: [...m.knowledgeFileIds, a.id] });
            } catch (err) {
              setError(errorMessage(err));
            }
          }}
        />
      </Section>
      <Section title="Memória individual registrada">
        {agent.memory.length === 0 ? (
          <p className="text-sm text-fg-subtle">Nada registrado ainda. As lições surgem das revisões do Sigma e dos pedidos de ajuste.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {agent.memory.map((mem) => (
              <li key={mem.id} className="flex items-start justify-between gap-2 rounded-md border border-line bg-ink-850 px-3 py-2 text-sm">
                <span><span className="text-fg-muted">{mem.content}</span> <span className="text-xs text-fg-subtle">· {mem.source}</span></span>
                <Button variant="ghost" size="sm" leftIcon={<Trash2 size={14} />} onClick={() => void studioApi.deleteMemory(agent.id, mem.id).then(onRefresh)}>Apagar</Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function AutonomyTab({ d, set }: { d: Draft; set: SetDraft }) {
  return (
    <div className="flex flex-col gap-6">
      <SegmentedControl
        label="Nível de autonomia"
        value={d.autonomy}
        onChange={(v) => set((x) => ({ ...x, autonomy: v }))}
        options={[
          { value: "assisted", label: "Assistido", description: "O agente sugere; você aprova cada execução (tarefas do Sigma e etapas de workflows)." },
          { value: "semi", label: "Semiautônomo", description: "Executa as tarefas autorizadas e pede aprovação para ações importantes (ações externas)." },
          { value: "autonomous", label: "Autônomo", description: "Executa fluxos autorizados dentro dos limites de créditos, ferramentas e permissões, registrando tudo; para quando algo exige aprovação." },
        ]}
      />
      <p className="-mt-3 text-xs text-fg-subtle">No Sigma vale sempre a regra mais restritiva entre a autonomia do projeto e a do agente. Ações externas importantes sempre exigem aprovação.</p>
      <Section title="Limites de consumo">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <Label hint="Também limita o tamanho máximo da resposta">Créditos por execução</Label>
            <Input type="number" min={1} max={5000} value={d.limits.maxCreditsPerRun} onChange={(e) => set((x) => ({ ...x, limits: { ...x.limits, maxCreditsPerRun: Math.max(1, Number(e.target.value) || 1) } }))} />
          </label>
          <label className="block">
            <Label hint="Ao atingir, o agente para até o dia seguinte">Créditos por dia</Label>
            <Input type="number" min={1} max={100000} value={d.limits.maxCreditsPerDay} onChange={(e) => set((x) => ({ ...x, limits: { ...x.limits, maxCreditsPerDay: Math.max(1, Number(e.target.value) || 1) } }))} />
          </label>
        </div>
      </Section>
      <Section title="Colaboração">
        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle label="Pode receber tarefas do Sigma" description="Nos projetos em que estiver autorizado" checked={d.collaboration.sigmaCanAssign} onChange={(v) => set((x) => ({ ...x, collaboration: { ...x.collaboration, sigmaCanAssign: v } }))} />
          <Toggle label="Pode ser etapa de workflows" checked={d.collaboration.workflows} onChange={(v) => set((x) => ({ ...x, collaboration: { ...x.collaboration, workflows: v } }))} />
        </div>
      </Section>
    </div>
  );
}

/** AI Profile Creator: avatares vetoriais gerados por IA, edição, regeneração e upload. */
function AvatarTab({ agent, d, set }: { agent: StudioAgentDTO; d: Draft; set: SetDraft }) {
  const [form, setForm] = useState({ style: "Ilustração vetorial minimalista", appearance: "", lighting: "Luz suave vinda de cima", colors: "Preto, grafite e vermelho", background: "Gradiente escuro" });
  const [edit, setEdit] = useState("");
  const [preview, setPreview] = useState<{ fileId: string; description: string } | null>(null);
  const [busy, setBusy] = useState<"gen" | "edit" | "upload" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const run = async (mode: "gen" | "edit") => {
    setBusy(mode);
    setError(null);
    try {
      const res = await studioApi.avatar(agent.id, { ...form, ...(mode === "edit" && preview ? { baseFileId: preview.fileId, editInstructions: edit } : {}) });
      setPreview(res);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">O AI Profile Creator gera avatares vetoriais com IA, em qualquer estilo ilustrado. Geração fotorrealista depende de um provedor de imagens (em breve). Você também pode enviar uma imagem própria.</p>
        <TextField label="Estilo artístico" value={form.style} max={200} onChange={(v) => setForm({ ...form, style: v })} placeholder="Ex.: flat, isométrico, art déco, line art, geométrico" />
        <TextField label="Aparência e características" rows={3} value={form.appearance} max={600} onChange={(v) => setForm({ ...form, appearance: v })} placeholder="Ex.: robô simpático com fones de ouvido e lupa" />
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label="Iluminação" value={form.lighting} max={200} onChange={(v) => setForm({ ...form, lighting: v })} />
          <TextField label="Cores" value={form.colors} max={200} onChange={(v) => setForm({ ...form, colors: v })} />
          <TextField label="Fundo" value={form.background} max={200} onChange={(v) => setForm({ ...form, background: v })} />
        </div>
        {error && <InlineAlert>{error}</InlineAlert>}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" loading={busy === "gen"} disabled={form.appearance.trim().length < 2} leftIcon={<Sparkles size={16} />} onClick={() => void run("gen")}>{preview ? "Regenerar" : "Gerar avatar"}</Button>
          <Button variant="secondary" loading={busy === "upload"} onClick={() => uploadRef.current?.click()}>Enviar imagem própria</Button>
          <input
            ref={uploadRef}
            type="file"
            hidden
            accept="image/png,image/jpeg,image/webp"
            data-testid="avatar-upload"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              setBusy("upload");
              setError(null);
              try {
                const a = await studioApi.upload(f);
                setPreview({ fileId: a.id, description: "Imagem enviada" });
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(null);
              }
            }}
          />
        </div>
        {preview && (
          <div className="flex flex-col gap-2">
            <TextField label="Editar o avatar gerado" value={edit} max={600} onChange={setEdit} placeholder="Ex.: troque o fundo por azul-escuro e deixe o sorriso maior" />
            <Button variant="ghost" size="sm" className="self-start" loading={busy === "edit"} disabled={!edit.trim()} leftIcon={<RotateCw size={14} />} onClick={() => void run("edit")}>Aplicar edição</Button>
          </div>
        )}
      </div>
      <div className="flex flex-col items-center gap-3">
        <Label>Pré-visualização</Label>
        <div className="grid size-56 place-items-center overflow-hidden rounded-xl border border-line-strong bg-ink-900">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={fileUrl(preview.fileId)} alt="Pré-visualização do avatar" className="size-full object-cover" />
          ) : (
            <StudioAvatar avatar={d.avatar} size={120} />
          )}
        </div>
        {preview && <p className="text-center text-xs text-fg-subtle">{preview.description}</p>}
        {preview && (
          <Button variant="primary" size="sm" leftIcon={<Check size={14} />} onClick={() => set((x) => ({ ...x, avatar: { ...x.avatar, fileId: preview.fileId } }))}>
            Usar este avatar
          </Button>
        )}
        {d.avatar.fileId && <Button variant="ghost" size="sm" onClick={() => set((x) => ({ ...x, avatar: { ...x.avatar, fileId: null } }))}>Voltar ao ícone</Button>}
        <p className="text-center text-xs text-fg-subtle">O avatar só é aplicado quando você salvar o agente.</p>
      </div>
    </div>
  );
}

function TestsTab({ agent, d, dirty, onRan }: { agent: StudioAgentDTO; d: Draft; dirty: boolean; onRan: () => void }) {
  const [mode, setMode] = useState<"chat" | "task">("chat");
  const [input, setInput] = useState("");
  const [ctx, setCtx] = useState("");
  const [allowTools, setAllowTools] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<TestRunDTO | null>(null);
  const runs = last ? [last, ...agent.tests.filter((t) => t.id !== last.id)] : agent.tests;
  return (
    <div className="flex flex-col gap-6">
      <InlineAlert tone="neutral">Ambiente controlado: sem projetos reais e sem ações externas. Cada teste consome créditos (execução + avaliação automática).{dirty && " O teste usará o rascunho atual, ainda não salvo."}</InlineAlert>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <SegmentedControl label="Tipo de teste" value={mode} onChange={setMode} options={[{ value: "chat", label: "Mensagem", description: "Conversa direta com o agente." }, { value: "task", label: "Tarefa simulada", description: "Executa como uma tarefa de projeto, no formato de entrega." }]} />
          <TextField label={mode === "chat" ? "Mensagem" : "Descrição da tarefa"} rows={4} value={input} onChange={setInput} max={8000} />
          <TextField label="Contexto de exemplo (opcional)" hint="Simula um briefing ou material do projeto" rows={3} value={ctx} onChange={setCtx} max={8000} />
          <Toggle label="Permitir ferramentas habilitadas (ex.: pesquisa na web)" checked={allowTools} onChange={setAllowTools} />
          {error && <InlineAlert>{error}</InlineAlert>}
          <Button
            variant="primary"
            loading={busy}
            disabled={!input.trim()}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                setLast(await studioApi.test(agent.id, { mode, input, sampleContext: ctx, allowTools, config: dirty ? d : undefined }));
                onRan();
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Executar teste
          </Button>
        </div>
        <div className="flex flex-col gap-3">
          {runs.length === 0 && <p className="text-sm text-fg-subtle">Os resultados dos testes aparecem aqui.</p>}
          {runs.slice(0, 6).map((r) => (
            <Card key={r.id} padding="sm" className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
                <Badge tone={r.status === "ok" ? (r.evaluation && r.evaluation.score >= 7 ? "success" : "warning") : "brand"}>
                  {r.status === "error" ? "Falhou" : r.evaluation ? `Nota ${r.evaluation.score.toFixed(1)}` : "Sem avaliação"}
                </Badge>
                {r.mode === "chat" ? "Mensagem" : "Tarefa"} · v{r.version} · {r.model} · {r.credits} crédito(s)
              </div>
              <p className="line-clamp-2 text-xs text-fg-subtle">Entrada: {r.input}</p>
              {r.error && <InlineAlert>{r.error}</InlineAlert>}
              {r.output && (
                <details open={r.id === last?.id} className="rounded-md border border-line bg-ink-900">
                  <summary className="cursor-pointer px-2.5 py-2 text-xs text-fg-subtle">Resposta</summary>
                  <Markdown className="px-3 pb-3">{r.output}</Markdown>
                </details>
              )}
              {r.evaluation && (
                <div className="text-xs">
                  <ul className="flex flex-col gap-0.5">{r.evaluation.instructionCompliance.map((c, i) => <li key={i} className={c.ok ? "text-fg-muted" : "text-brand"}>{c.ok ? "✓" : "✗"} {c.item}{c.note ? ` — ${c.note}` : ""}</li>)}</ul>
                  {r.evaluation.issues.length > 0 && <p className="mt-1 text-warning">Falhas: {r.evaluation.issues.join("; ")}</p>}
                  {r.evaluation.suggestions.length > 0 && <p className="mt-1 text-fg-subtle">Sugestões: {r.evaluation.suggestions.join("; ")}</p>}
                </div>
              )}
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

function VersionsTab({ agent, onRestore }: { agent: StudioAgentDTO; onRestore: (v: number) => void }) {
  return (
    <ul className="flex flex-col divide-y divide-line">
      {agent.versions.map((v) => (
        <li key={v.version} className="flex items-center justify-between gap-3 py-3 text-sm">
          <span>
            <span className="font-medium">v{v.version}</span> <span className="text-fg-muted">— {v.note}</span>
            <span className="block text-xs text-fg-subtle">{new Date(v.createdAt).toLocaleString("pt-BR")} · {v.createdBy}</span>
          </span>
          {v.version === agent.version ? <Badge tone="success">Atual</Badge> : <Button variant="ghost" size="sm" leftIcon={<RotateCw size={14} />} onClick={() => onRestore(v.version)}>Restaurar</Button>}
        </li>
      ))}
    </ul>
  );
}

function ProjectsTab({ agent, onSaved }: { agent: StudioAgentDTO; onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(agent.projectSettings.map((p) => [p.projectId, p.extraInstructions])));
  const [msg, setMsg] = useState<string | null>(null);
  if (agent.status === "draft") return <p className="text-sm text-fg-subtle">Ative o agente e adicione-o a projetos (em Meus Agentes ou nos Ajustes do Sigma) para configurar instruções por projeto.</p>;
  if (!agent.projectSettings.length) return <p className="text-sm text-fg-subtle">O agente ainda não está autorizado em nenhum projeto.</p>;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-fg-muted">Instruções específicas por projeto, somadas às configurações globais do agente.</p>
      {msg && <InlineAlert tone="success">{msg}</InlineAlert>}
      {agent.projectSettings.map((p) => (
        <Card key={p.projectId} padding="sm" className="flex flex-col gap-2">
          <div className="text-sm font-medium">{p.projectName}</div>
          <Textarea aria-label={`Instruções para ${p.projectName}`} rows={2} value={values[p.projectId] ?? ""} onChange={(e) => setValues({ ...values, [p.projectId]: e.target.value })} className="min-h-0" />
          <Button variant="secondary" size="sm" className="self-start" onClick={() => void studioApi.projectSettings(agent.id, p.projectId, values[p.projectId] ?? "").then(() => { setMsg("Salvo."); onSaved(); })}>Salvar</Button>
        </Card>
      ))}
    </div>
  );
}

/* =====================================================================
 * Editor
 * ===================================================================== */

const STATUS = { draft: { label: "Rascunho", tone: "outline" as const }, active: { label: "Ativo", tone: "success" as const }, inactive: { label: "Desativado", tone: "outline" as const } };

const MODEL_CAP: Record<string, string> = { text: "texto", reasoning: "raciocínio", vision: "leitura de imagens", pdf: "PDF", web_research: "pesquisa na internet", structured: "saída estruturada" };

export function AgentEditor({ agentId, Link, onNavigate }: { agentId: string; Link: LinkComp; onNavigate: (href: string) => void }) {
  const qc = useQueryClient();
  const query = useStudioAgent(agentId);
  const agent = query.data;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tab, setTab] = useState("identity");
  const [saveOpen, setSaveOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const baseVersion = useRef(0);

  useEffect(() => {
    if (agent && (!draft || agent.version !== baseVersion.current)) {
      setDraft(agent.config);
      baseVersion.current = agent.version;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent?.version, agent?.id]);

  if (query.isLoading || (!draft && agent)) return <LoadingState label="Abrindo agente…" />;
  if (query.isError || !agent || !draft) return <ErrorState title="Agente não encontrado" description={query.error ? errorMessage(query.error) : undefined} onRetry={() => onNavigate("/agentes/studio")} retryLabel="Voltar ao Studio" />;

  const dirty = JSON.stringify(draft) !== JSON.stringify(agent.config);
  const set: SetDraft = (fn) => setDraft((d) => (d ? fn(d) : d));
  const refresh = () => void qc.invalidateQueries({ queryKey: ["agents"] });
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    setMsg(null);
    try {
      const r = await fn();
      if (r && typeof r === "object" && "config" in r) qc.setQueryData(studioKeys.agent(agentId), r);
      refresh();
      if (ok) setMsg({ tone: "success", text: ok });
    } catch (e) {
      setMsg({ tone: "danger", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const exportFile = async () => {
    const data = await studioApi.exportConfig(agent.id);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${draft.identity.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.agent.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <AgentsNav current="studio" Link={Link} />
      <header className="mt-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <StudioAvatar avatar={draft.avatar} size={56} active={agent.status === "active"} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-semibold tracking-tight">{draft.identity.name}</h1>
              <Badge tone={STATUS[agent.status].tone}>{STATUS[agent.status].label}</Badge>
              <Badge tone="outline">v{agent.version}</Badge>
              {agent.visibility === "submitted" && <Badge tone="warning">Em revisão para o Marketplace</Badge>}
            </div>
            <p className={cn("mt-1 text-sm", dirty ? "text-warning" : "text-fg-subtle")}>{dirty ? "Alterações não salvas" : agent.lastTest ? `Último teste: ${agent.lastTest.score.toFixed(1)}/10` : "Teste o agente antes de ativar"}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => setTab("tests")}>Testar</Button>
          {agent.status === "active" ? (
            <Button variant="ghost" loading={busy === "act"} onClick={() => void act("act", () => studioApi.activate(agent.id, false), "Agente desativado.")}>Desativar</Button>
          ) : (
            <Button variant="secondary" loading={busy === "act"} disabled={dirty} title={dirty ? "Salve antes de ativar" : undefined} onClick={() => void act("act", () => studioApi.activate(agent.id, true), "Agente ativado: disponível em Meus Agentes e para o Sigma.")}>Ativar</Button>
          )}
          <Button variant="primary" disabled={!dirty} onClick={() => setSaveOpen(true)}>Salvar versão</Button>
          <ActionMenu
            label="Mais ações"
            items={[
              { label: "Duplicar", icon: <Copy size={15} />, onSelect: () => void act("dup", async () => { const c = await studioApi.duplicate(agent.id); onNavigate(`/agentes/studio/${c.id}`); }) },
              { label: "Exportar configuração", icon: <ArrowRight size={15} />, onSelect: () => void exportFile() },
              { label: "Enviar para revisão (Marketplace)", disabled: agent.visibility !== "private", onSelect: () => void act("sub", () => studioApi.submit(agent.id), "Enviado para revisão. Nada é publicado sem aprovação.") },
              { label: "Excluir", icon: <Trash2 size={15} />, danger: true, onSelect: () => setConfirmDelete(true) },
            ]}
          />
        </div>
      </header>
      {msg && <InlineAlert tone={msg.tone} className="mt-4">{msg.text}</InlineAlert>}

      <Tabs
        className="mt-6"
        value={tab}
        onChange={setTab}
        items={[
          { id: "identity", label: "Identidade" },
          { id: "instructions", label: "Instruções" },
          { id: "model", label: "Modelo" },
          { id: "tools", label: "Ferramentas" },
          { id: "memory", label: "Memória" },
          { id: "autonomy", label: "Autonomia" },
          { id: "avatar", label: "Avatar" },
          { id: "tests", label: "Testes" },
          { id: "versions", label: "Versões" },
          { id: "projects", label: "Projetos" },
        ]}
      />
      <TabPanel id={tab} className="py-6">
        {tab === "identity" && <IdentityTab d={draft} set={set} />}
        {tab === "instructions" && <InstructionsTab agent={agent} d={draft} set={set} />}
        {tab === "model" && <ModelTab d={draft} set={set} />}
        {tab === "tools" && <ToolsTab d={draft} set={set} />}
        {tab === "memory" && <MemoryTab agent={agent} d={draft} set={set} onRefresh={() => void query.refetch()} />}
        {tab === "autonomy" && <AutonomyTab d={draft} set={set} />}
        {tab === "avatar" && <AvatarTab agent={agent} d={draft} set={set} />}
        {tab === "tests" && <TestsTab agent={agent} d={draft} dirty={dirty} onRan={() => void query.refetch()} />}
        {tab === "versions" && <VersionsTab agent={agent} onRestore={(v) => void act("restore", () => studioApi.restore(agent.id, v), `Versão ${v} restaurada como nova versão.`)} />}
        {tab === "projects" && <ProjectsTab agent={agent} onSaved={() => void query.refetch()} />}
      </TabPanel>

      <Dialog
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="Salvar nova versão"
        description="Cada versão fica registrada e pode ser restaurada."
        footer={
          <>
            <Button variant="ghost" onClick={() => setSaveOpen(false)}>Cancelar</Button>
            <Button
              variant="primary"
              loading={busy === "save"}
              onClick={() =>
                void act("save", async () => {
                  const r = await studioApi.save(agent.id, draft, note, agent.version);
                  setSaveOpen(false);
                  setNote("");
                  return r;
                }, "Versão salva.")
              }
            >
              Salvar
            </Button>
          </>
        }
      >
        <Input aria-label="Descrição da alteração" placeholder="O que mudou? (opcional)" value={note} onChange={(e) => setNote(e.target.value)} />
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Excluir agente?"
        description="Ele deixa de trabalhar nos projetos e some do Studio. Versões, testes e o histórico de tarefas são preservados."
        confirmLabel="Excluir"
        onConfirm={() => void act("del", async () => { await studioApi.remove(agent.id); onNavigate("/agentes/studio"); })}
      />
    </div>
  );
}
