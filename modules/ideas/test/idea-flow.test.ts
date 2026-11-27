import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { FakeProvider, type AIProvider } from "@seo-master/ai";
import { SIGMA_HANDOFF_EVENT, type Briefing } from "@seo-master/contracts";
import {
  asSystem,
  createDb,
  domainEvents,
  files,
  usageEvents,
  users,
  withUser,
  workspaceMembers,
  workspaces,
  type DbHandle,
} from "@seo-master/db";
import { DomainError, IdeaService, type Actor } from "../src";

const noUpdates = {
  idea: null, goal: null, audience: null, niche: null, format: null, duration: null,
  visualStyle: null, narrativeStyle: null, newReferences: [], newConstraints: [], newPreferences: [], newNotes: [], skippedTopics: [],
};

const sampleBriefing = (over: Partial<Briefing> = {}): Briefing => ({
  projectName: "Finanças em 60s",
  coreIdea: "Série de Shorts de finanças para iniciantes",
  objective: "Crescer inscritos",
  targetAudience: "Jovens adultos",
  niche: "Finanças pessoais",
  format: "YouTube Shorts",
  visualStyle: "Minimalista",
  narrativeStyle: "Didático",
  estimatedDuration: "45–60 s",
  references: [],
  requirements: [],
  constraints: [],
  attachments: [], // o modelo "esquece" os anexos: o serviço deve repor
  notes: [],
  ...over,
});

let h: DbHandle;
let A: Actor;
let B: Actor;
let fileId = "";

async function makeActor(name: string): Promise<Actor> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${name}@test.dev`, name }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name, createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  return { userId, workspaceId };
}

function service(ai: AIProvider) {
  return new IdeaService({ db: h.db, ai, files: { read: async () => Buffer.from("") } });
}

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
  A = await makeActor("a");
  B = await makeActor("b");
  fileId = await withUser(h.db, A.userId, async (tx) => {
    const [f] = await tx
      .insert(files)
      .values({
        workspaceId: A.workspaceId, uploadedBy: A.userId, name: "roteiro-base.md", mimeType: "text/markdown",
        size: 42, storageKey: "k", sha256: "x", textExcerpt: "# Roteiro\nGancho forte nos 3 primeiros segundos.",
      })
      .returning();
    return f!.id;
  });
});
afterAll(() => h.close());

describe("Idea Studio — fluxo completo até o Sigma Agent", () => {
  it("entrevista, briefing, revisão, edição, confirmação e transferência sem perda", async () => {
    const ai = new FakeProvider()
      .on("ideas.interview_turn", () => ({
        reply: "Ótimo! Qual é o objetivo principal: ganhar inscritos, vender um curso ou outra coisa?",
        title: "Finanças em 60s",
        updates: {
          ...noUpdates,
          idea: "Série de Shorts sobre finanças para iniciantes",
          format: "YouTube Shorts",
          newConstraints: ["Não recomendar investimentos específicos"],
          newReferences: [{ title: "Canal Me Poupe", url: null, note: "tom didático" }],
        },
        readyForBriefing: false,
      }))
      .on("ideas.interview_turn", () => ({
        reply: "Perfeito, vou organizar tudo no briefing.",
        title: null,
        updates: { ...noUpdates, goal: "Ganhar inscritos", audience: "Jovens de 18 a 25 anos", newPreferences: ["Legendas grandes"] },
        readyForBriefing: true,
      }))
      .on("ideas.briefing", () => sampleBriefing())
      .on("ideas.briefing_revision", () => ({
        reply: "Ajustei a duração para 30 segundos.",
        revisedBriefing: sampleBriefing({ estimatedDuration: "30 s" }),
      }));
    const svc = service(ai);

    // 1. Ideia inicial com anexo
    let idea = await svc.create(A, { text: "Quero fazer Shorts de finanças. Nada de indicar investimentos.", attachmentIds: [fileId] });
    expect(idea.status).toBe("interviewing");
    expect(idea.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(idea.facts.format).toBe("YouTube Shorts");
    expect(idea.missingTopics).not.toContain("format");
    expect(idea.title).toBe("Finanças em 60s");

    // O anexo foi entregue à IA como documento
    const firstCall = ai.calls[0]!;
    expect(JSON.stringify(firstCall.messages)).toContain("Gancho forte");
    expect(JSON.stringify(firstCall.messages)).toContain("<estado_da_entrevista>");

    // 2. Resposta do usuário -> entrevista suficiente -> briefing automático
    idea = await svc.sendMessage(A, idea.id, { text: "Ganhar inscritos, público de 18 a 25. Gosto de legendas grandes.", attachmentIds: [] });
    expect(idea.status).toBe("briefing_review");
    expect(idea.briefing?.version).toBe(1);
    // Reconciliação: anexo, restrição, referência e preferência preservados
    expect(idea.briefing!.data.attachments.map((a) => a.fileId)).toEqual([fileId]);
    expect(idea.briefing!.data.constraints).toContain("Não recomendar investimentos específicos");
    expect(idea.briefing!.data.references.map((r) => r.title)).toContain("Canal Me Poupe");
    expect(idea.briefing!.data.requirements.join(" ")).toContain("Legendas grandes");

    // 3. Pedido de ajuste pelo chat -> nova versão
    idea = await svc.sendMessage(A, idea.id, { text: "Prefiro 30 segundos.", attachmentIds: [] });
    expect(idea.briefing?.version).toBe(2);
    expect(idea.briefing?.data.estimatedDuration).toBe("30 s");
    expect(idea.briefing?.data.attachments).toHaveLength(1);

    // 4. Edição manual (autosave) atualiza o rascunho atual
    idea = await svc.updateBriefing(A, idea.id, { ...idea.briefing!.data, visualStyle: "Fundo preto e tipografia branca" }, 2);
    // Edição baseada em versão antiga é recusada (não sobrescreve revisão da IA)
    await expect(svc.updateBriefing(A, idea.id, idea.briefing!.data, 1)).rejects.toMatchObject({ code: "conflict" });
    expect(idea.briefing?.version).toBe(2);
    expect(idea.briefing?.source).toBe("user_edit");

    // 5. Não envia sem confirmar
    await expect(svc.sendToSigma(A, idea.id)).rejects.toBeInstanceOf(DomainError);

    // 6. Confirma e envia
    idea = await svc.confirmBriefing(A, idea.id);
    expect(idea.status).toBe("confirmed");
    const { projectId, idea: sent } = await svc.sendToSigma(A, idea.id);
    expect(sent.status).toBe("sent_to_sigma");
    expect(sent.projectId).toBe(projectId);

    // 7. Pacote do Sigma contém TUDO
    const ctx = await svc.getProjectContext(A, projectId);
    expect(ctx.briefing.visualStyle).toBe("Fundo preto e tipografia branca");
    expect(ctx.source.briefingVersion).toBe(2);
    const chatTurns = sent.messages.filter((m) => m.kind !== "event").length;
    expect(ctx.interview.transcript.filter((m) => m.kind !== "event")).toHaveLength(chatTurns);
    expect(ctx.interview.transcript[0]!.attachmentIds).toEqual([fileId]);
    expect(ctx.interview.facts.audience).toBe("Jovens de 18 a 25 anos");
    expect(ctx.attachments.map((a) => a.id)).toEqual([fileId]);
    expect(ctx.attachments[0]!.textExcerpt).toContain("Gancho forte");
    expect(ctx.userDirectives.constraints).toContain("Não recomendar investimentos específicos");
    expect(ctx.userDirectives.preferences).toContain("Legendas grandes");

    // 8. Evento no outbox para o Sigma e consumo de IA registrado
    const events = await asSystem(h.db, (tx) => tx.select().from(domainEvents).where(eq(domainEvents.aggregateId, projectId)));
    expect(events.map((e) => e.type)).toEqual([SIGMA_HANDOFF_EVENT]);
    const usage = await asSystem(h.db, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.workspaceId, A.workspaceId)));
    expect(usage.map((u) => u.purpose).sort()).toEqual(["ideas.briefing", "ideas.briefing_revision", "ideas.interview_turn", "ideas.interview_turn"]);

    // 9. Ideia antiga -> novo projeto (segunda transferência)
    const again = await svc.sendToSigma(A, idea.id);
    expect(again.projectId).not.toBe(projectId);

    // 10. Editar briefing confirmado cria nova versão e exige nova confirmação
    const edited = await svc.updateBriefing(A, idea.id, { ...ctx.briefing, notes: ["Gravar em lote"] }, 2);
    expect(edited.briefing?.version).toBe(3);
    expect(edited.briefing?.status).toBe("draft");
    await expect(svc.sendToSigma(A, idea.id)).rejects.toThrow(/Confirme/);
  });

  it("isola ideias entre usuários", async () => {
    const svc = service(new FakeProvider());
    const mine = await svc.create(A, {});
    await expect(svc.get(B, mine.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(svc.remove(B, mine.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await svc.list(B)).map((i) => i.id)).not.toContain(mine.id);
    // Anexo de outro workspace é recusado
    await expect(svc.sendMessage(B, (await svc.create(B, {})).id, { text: "oi", attachmentIds: [fileId] })).rejects.toMatchObject({
      code: "validation_error",
    });
  });

  it("salva a mensagem mesmo se a IA falhar e permite tentar de novo", async () => {
    const offline = service({ id: "off", available: false, generateStructured: async () => { throw new Error("x"); } });
    const idea = await offline.create(A, {});
    await expect(offline.sendMessage(A, idea.id, { text: "Ideia de vlog de viagem", attachmentIds: [] })).rejects.toMatchObject({
      code: "ai_unavailable",
    });
    const saved = await offline.get(A, idea.id);
    expect(saved.messages.map((m) => m.content)).toEqual(["Ideia de vlog de viagem"]);

    const online = service(
      new FakeProvider().on("ideas.interview_turn", () => ({ reply: "Para quem é o vlog?", title: "Vlog de viagem", updates: noUpdates, readyForBriefing: false })),
    );
    const retried = await online.respond(A, idea.id);
    expect(retried.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("duplica (sem eventos de envio) e exclui ideias", async () => {
    const ai = new FakeProvider()
      .on("ideas.interview_turn", () => ({ reply: "Ok", title: "Podcast", updates: { ...noUpdates, idea: "Podcast", goal: "Autoridade", audience: "Devs", format: "Vídeo longo" }, readyForBriefing: true }))
      .on("ideas.briefing", () => sampleBriefing({ projectName: "Podcast Dev" }));
    const svc = service(ai);
    const idea = await svc.create(A, { text: "Podcast para devs", attachmentIds: [] });
    await svc.confirmBriefing(A, idea.id);
    await svc.sendToSigma(A, idea.id);

    const copy = await svc.duplicate(A, idea.id);
    expect(copy.id).not.toBe(idea.id);
    expect(copy.status).toBe("briefing_review");
    expect(copy.briefing?.data.projectName).toBe("Podcast Dev");
    expect(copy.briefing?.status).toBe("draft");
    expect(copy.messages.some((m) => m.kind === "event")).toBe(false);
    expect(copy.projectId).toBeNull();

    await svc.remove(A, copy.id);
    expect((await svc.list(A)).map((i) => i.id)).not.toContain(copy.id);
  });
});
