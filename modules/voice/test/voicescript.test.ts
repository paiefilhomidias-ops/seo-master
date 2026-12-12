import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import { FakeProvider, ProviderHealth } from "@seo-master/ai";
import { AgentCoreService } from "@seo-master/agent-core";
import { MarketplaceService } from "@seo-master/module-agents";
import { CreditService } from "@seo-master/billing";
import type { ProposalAnnotations, ProposalEdit, ScriptDoc, VoiceScriptAgentOutput } from "@seo-master/contracts";
import { asSystem, createDb, ideaBriefings, ideas, projectFiles, projectTasks, projects, taskResults, users, voiceSegments, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { FakeTTSProvider, VoiceScriptService, VoiceoverService, applyProposal, diffTexts, docFromText, docText, localIssues, pausePlan, unitsOf, validateAgentOutput, type Actor, type VoiceStorage } from "../src";

let h: DbHandle;
const root = mkdtempSync(join(tmpdir(), "sm-vs-t-"));
const p = (k: string) => join(root, k);
const storage: VoiceStorage = {
  localPath: p,
  read: (k) => readFile(p(k)),
  async put(k, d) {
    await mkdir(dirname(p(k)), { recursive: true });
    await writeFile(p(k), d);
  },
};

async function makeActor(name: string): Promise<Actor> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${name}-${userId}@t.dev`, name }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name, createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  await new CreditService(h.db).ensureMonthlyGrant(workspaceId);
  return { userId, workspaceId };
}

const notes: { projectId: string; type: string; summary: string }[] = [];
function setup(ai = new FakeProvider({ inputTokens: 300, outputTokens: 200 })) {
  const credits = new CreditService(h.db);
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const core = new AgentCoreService({ db: h.db, ai, credits, resolver: market.directory, configured: { anthropic: true }, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1000 }), log: { error: () => {} } });
  const voice = new VoiceoverService({ db: h.db, tts: new FakeTTSProvider(), credits, storage, core, log: { error: () => {} } });
  const sigma = { note: async (_a: Actor, projectId: string, n: { type: string; summary: string }) => void notes.push({ projectId, ...n }) };
  return { svc: new VoiceScriptService({ db: h.db, core, voice, storage, sigma }), voice, ai };
}

const SCRIPT = `## Abertura
Você sabia que o Sr. Silva economizou R$ 2.500 em 3 meses? Pois é. [música sobe]

Hoje eu mostro três passos simples. O primeiro passo é anotar tudo. O segundo passo é cortar o que sobra.

No fim, você decide o ritmo.`;

const answer = (extra: Partial<VoiceScriptAgentOutput> = {}): VoiceScriptAgentOutput => ({
  analysis: [{ unit: "s1", aspect: "pronúncia", note: "Abreviação e valor em algarismos." }],
  edits: [
    { from: "s1", to: "s1", text: "Você sabia que o senhor Silva economizou dois mil e quinhentos reais em três meses?", kind: "pronúncia", reason: "Por extenso para a voz." },
    { from: "s4", to: "s5", text: "O primeiro passo? Anotar tudo. O segundo: cortar o que sobra.", kind: "ritmo", reason: "Frases mais curtas e menos repetição." },
  ],
  pauses: [{ after: "s2", ms: 700, reason: "Respiro antes do conteúdo." }, { after: "s5", ms: 420, reason: "Fecha a lista." }],
  emphasis: [{ unit: "s3", words: "três passos", reason: "Promessa do vídeo." }],
  intonation: [{ unit: "s6", tone: "firmeza", reason: "Conclusão." }],
  pronunciation: [{ term: "Silva", spoken: "Sil-va", reason: "Nome próprio." }],
  notes: "",
  ...extra,
});

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("VoiceScript Architect — documento", () => {
  it("divide em parágrafos e frases, tira Markdown e indicações de cena e conta o que saiu", () => {
    const { doc, removedCues } = docFromText(SCRIPT);
    expect(removedCues).toBe(1);
    expect(doc.paragraphs.map((x) => x.sentences.map((s) => s.text))).toEqual([
      ["Você sabia que o Sr. Silva economizou R$ 2.500 em 3 meses?", "Pois é."],
      ["Hoje eu mostro três passos simples.", "O primeiro passo é anotar tudo.", "O segundo passo é cortar o que sobra."],
      ["No fim, você decide o ritmo."],
    ]);
    expect(unitsOf(doc).map((u) => u.n)).toEqual([1, 2, 3, 4, 5, 6]);
    // reaproveita indicações de frases idênticas
    doc.paragraphs[1]!.sentences[0]!.pauseAfterMs = 500;
    const again = docFromText(docText(doc) + " Mais uma frase.", doc).doc;
    expect(again.paragraphs[1]!.sentences[0]!.pauseAfterMs).toBe(500);
  });

  it("valida a saída do agente: só frases editáveis, sem sobreposição, sem cruzar parágrafos e sem marcações", () => {
    const { doc } = docFromText(SCRIPT);
    const units = unitsOf(doc);
    const out = answer({
      edits: [
        ...answer().edits,
        { from: "s2", to: "s3", text: "Cruza parágrafos.", kind: "fluidez", reason: "x" },
        { from: "s5", to: "s5", text: "Sobreposta.", kind: "ritmo", reason: "x" },
        { from: "s6", to: "s6", text: "No fim, <break time=\"1s\"/> você **decide** o ritmo. [pausa]", kind: "ênfase", reason: "x" },
        { from: "s9", to: "s9", text: "Não existe.", kind: "ritmo", reason: "x" },
      ],
    });
    const v = validateAgentOutput(out, units, new Set([1, 2, 3, 4, 5, 6]));
    expect(v.edits.map((e) => [e.from, e.to])).toEqual([[1, 1], [4, 5]]);
    expect(v.warnings[0]).toContain("4 alteração(ões)");
    // a do s6 virou igual ao original depois da limpeza → descartada também
    const only = validateAgentOutput(answer(), units, new Set([4, 5, 6]));
    expect(only.edits.map((e) => e.from)).toEqual([4]);
    expect(only.annotations.pauses.map((x) => x.after)).toEqual([5]);
    expect(only.annotations.emphasis).toEqual([]);
  });

  it("aplica só o que foi aceito; pausas, ênfases e entonação seguem a frase certa", () => {
    const { doc } = docFromText(SCRIPT);
    const v = validateAgentOutput(answer(), unitsOf(doc), new Set([1, 2, 3, 4, 5, 6]));
    const take = (ids: string[]) => (id: string) => ids.includes(id);
    const r = applyProposal(doc, v.edits as ProposalEdit[], v.annotations as ProposalAnnotations, take(["e2", "p1", "p2", "m1", "t1", "r1"]));
    expect(docText(r.doc)).toBe("Você sabia que o Sr. Silva economizou R$ 2.500 em 3 meses? Pois é.\n\nHoje eu mostro três passos simples. O primeiro passo? Anotar tudo. O segundo: cortar o que sobra.\n\nNo fim, você decide o ritmo.");
    const s = r.doc.paragraphs.flatMap((x) => x.sentences);
    expect(s.find((x) => x.text === "Pois é.")!.pauseAfterMs).toBe(700);
    expect(s.find((x) => x.text === "O segundo: cortar o que sobra.")!.pauseAfterMs).toBe(400); // arredondada a múltiplos de 50 ms
    expect(s.find((x) => x.text.startsWith("Hoje"))!.emphasis).toEqual(["três passos"]);
    expect(s.find((x) => x.text.startsWith("No fim"))!.intonation).toBe("firmeza");
    expect(r.doc.pronunciation).toEqual([{ term: "Silva", spoken: "Sil-va", note: "Nome próprio." }]);
    expect(r.skipped).toEqual([]);
    // remoção de frase: pausa ligada a ela é relatada, não aplicada em outro lugar
    const rm = applyProposal(doc, [{ id: "x", from: 2, to: 2, paragraph: 0, original: "Pois é.", text: "", kind: "repetição", reason: "", decision: "accepted" }], { pauses: [{ id: "p", after: 2, ms: 500, reason: "", decision: "accepted" }], emphasis: [], intonation: [], pronunciation: [] });
    expect(rm.doc.paragraphs[0]!.sentences.map((x) => x.text)).toEqual(["Você sabia que o Sr. Silva economizou R$ 2.500 em 3 meses?"]);
    expect(rm.skipped[0]).toContain("removida");
  });

  it("verificação local e comparação por frase e por palavra", () => {
    const { doc } = docFromText(SCRIPT);
    const issues = localIssues(doc);
    expect(issues.filter((i) => i.unit === 1).map((i) => i.aspect)).toEqual(expect.arrayContaining(["pronúncia"]));
    expect(issues.some((i) => i.unit === 5 && i.aspect === "repetição")).toBe(true);
    const d = diffTexts("A casa é azul. O céu é claro.", "A casa é verde. O céu é claro. Fim.");
    expect(d.map((r) => r.type)).toEqual(["changed", "same", "add"]);
    expect(d[0]!.type === "changed" && d[0]!.parts.filter((x) => x.type !== "same").map((x) => x.text)).toEqual(["azul.", "verde."]);
  });

  it("casa as pausas com as frases da narração e relata as que não coincidem", () => {
    const doc: ScriptDoc = { paragraphs: [{ sentences: [{ text: "Um dois três.", pauseAfterMs: 600, emphasis: [], intonation: null }, { text: "Quatro cinco.", pauseAfterMs: 300, emphasis: [], intonation: null }, { text: "Seis.", pauseAfterMs: null, emphasis: [], intonation: null }] }], pronunciation: [] };
    expect(pausePlan(doc, ["Um dois três.", "Quatro cinco.", "Seis."])).toEqual({ apply: [{ segment: 0, ms: 600 }, { segment: 1, ms: 300 }], skipped: 0 });
    expect(pausePlan(doc, ["Um dois três. Quatro cinco.", "Seis."])).toEqual({ apply: [{ segment: 0, ms: 300 }], skipped: 1 });
  });
});

describe("VoiceScript Architect — serviço", () => {
  it("adapta com o contexto do projeto e da ideia, decide por alteração, preserva o original e versiona", async () => {
    const A = await makeActor("a");
    const B = await makeActor("b");
    const { project, idea } = await withUser(h.db, A.userId, async (tx) => {
      const [project] = await tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Finanças em casa", description: "Série sobre orçamento doméstico", createdBy: A.userId }).returning();
      const [idea] = await tx.insert(ideas).values({ workspaceId: A.workspaceId, createdBy: A.userId, title: "Economizar sem sofrer", facts: {}, projectId: project!.id }).returning();
      await tx.insert(ideaBriefings).values({ ideaId: idea!.id, workspaceId: A.workspaceId, version: 1, status: "confirmed", source: "ai", data: { projectName: "Economizar", coreIdea: "Três passos para economizar", objective: "Ensinar", targetAudience: "Famílias jovens", niche: "finanças pessoais", format: "vídeo longo", visualStyle: "", narrativeStyle: "leve e próximo", estimatedDuration: "8 minutos", references: [], requirements: [], constraints: ["sem promessas de enriquecimento"], attachments: [], notes: [] } });
      return { project: project!, idea: idea! };
    });
    const ai = new FakeProvider({ inputTokens: 300, outputTokens: 200 });
    const prompts: string[] = [];
    let next = answer();
    ai.on("voicescript.adapt", (r) => {
      prompts.push(String(r.messages[0]!.content));
      return next;
    });
    const { svc } = setup(ai);
    const s = await svc.create(A, { name: "Ep. 1", text: SCRIPT, language: "pt", style: "conversacional", projectId: null, channelId: null, ideaId: idea.id, source: "manual", sourceRef: null });
    expect(s.project?.id).toBe(project.id); // herdado da ideia
    expect(s.current).toMatchObject({ number: 1, kind: "original" });
    expect(s.versions[0]!.label).toContain("1 indicação(ões) de cena");
    expect(s.context.find((c) => c.key === "audience")).toMatchObject({ value: "Famílias jovens", source: "Idea Studio" });
    await expect(svc.get(B, s.id)).rejects.toMatchObject({ code: "not_found" });

    const { script } = await svc.adapt(A, s.id, { scope: { kind: "full" }, instructions: "Tom de amigo" });
    expect(prompts[0]).toContain("Conversacional");
    expect(prompts[0]).toContain("Famílias jovens");
    expect(prompts[0]).toContain("sem promessas de enriquecimento");
    expect(prompts[0]).toContain("Tom de amigo");
    expect(prompts[0]).toContain("s4: O primeiro passo é anotar tudo.");
    const prop = script.proposal!;
    expect(prop.edits.map((e) => e.decision)).toEqual(["pending", "pending"]);
    expect(prop.warnings.join(" ")).toContain("Números");
    expect(prop.analysis[0]).toMatchObject({ unit: 1, source: "agente" });

    await expect(svc.apply(A, prop.id)).rejects.toMatchObject({ code: "validation_error" }); // nada aceito
    await svc.decide(A, prop.id, { e1: "rejected", e2: "accepted", p1: "accepted", m1: "accepted" });
    const applied = await svc.apply(A, prop.id);
    expect(applied.script.currentVersion).toBe(2);
    expect(applied.script.current.text).toContain("O primeiro passo? Anotar tudo.");
    expect(applied.script.current.text).toContain("Sr. Silva"); // rejeitada
    expect(applied.script.originalText).toBe(SCRIPT); // original intocado
    expect(applied.script.proposal).toBeNull();
    await expect(svc.decide(A, prop.id, { e1: "accepted" })).rejects.toMatchObject({ code: "conflict" });

    // trecho selecionado: só o 3º parágrafo é editável
    next = answer({ edits: [{ from: "s1", to: "s1", text: "Fora do trecho.", kind: "clareza", reason: "x" }, { from: "s7", to: "s7", text: "No fim, quem decide o ritmo é você.", kind: "ênfase", reason: "Ênfase no fim." }] });
    const part = await svc.adapt(A, s.id, { scope: { kind: "paragraphs", indexes: [2] }, instructions: "" });
    expect(prompts[1]).toContain("(contexto) s1:");
    expect(prompts[1]).toContain("\ns7: No fim"); // v2 renumerou as frases
    expect(part.script.proposal!.edits.map((e) => e.from)).toEqual([7]);
    expect(part.script.proposal!.warnings[0]).toContain("descartada");

    // a versão mudou → a proposta antiga não se aplica por cima
    await svc.saveVersion(A, s.id, { text: applied.script.current.text.replace("Hoje eu mostro", "Hoje mostro"), label: "" });
    await svc.decide(A, part.script.proposal!.id, { e1: "accepted" });
    await expect(svc.apply(A, part.script.proposal!.id)).rejects.toMatchObject({ code: "conflict" });
    let cur = await svc.get(A, s.id);
    expect(cur.currentVersion).toBe(3);
    expect(cur.current.doc.paragraphs[0]!.sentences[1]!.pauseAfterMs).toBe(700); // manteve a pausa na edição manual
    await expect(svc.saveVersion(A, s.id, { text: cur.current.text, label: "" })).rejects.toMatchObject({ code: "conflict" });

    // restaurar cria nova versão (nada se perde)
    cur = await svc.restore(A, s.id, 1);
    expect(cur.currentVersion).toBe(4);
    expect(cur.current.text).toContain("O primeiro passo é anotar tudo.");
    expect((await svc.getVersion(A, s.id, 2)).text).toContain("O primeiro passo? Anotar tudo.");
    expect(cur.versions.map((v) => v.kind)).toEqual(["restore", "manual", "adaptation", "original"]);

    // ajuste de indicação com validação
    await expect(svc.patchSentence(A, s.id, { paragraph: 1, sentence: 0, emphasis: ["inexistente"] })).rejects.toMatchObject({ code: "validation_error" });
    cur = await svc.patchSentence(A, s.id, { paragraph: 1, sentence: 0, pauseAfterMs: 900, emphasis: ["três passos"] });
    expect(cur.current.doc.paragraphs[1]!.sentences[0]).toMatchObject({ pauseAfterMs: 900, emphasis: ["três passos"] });

    // a proposta desatualizada fica pendente até ser descartada
    let list = await svc.list(A, { projectId: project.id });
    expect(list).toHaveLength(1);
    expect(list[0]!.pendingProposal).toBe(true);
    await svc.discard(A, part.script.proposal!.id);
    list = await svc.list(A, { projectId: project.id, q: "Silva" });
    expect(list[0]!.pendingProposal).toBe(false);
    expect((await svc.proposals(A, s.id)).map((x) => x.status)).toEqual(["discarded", "applied"]);
    expect((await svc.list(B)).length).toBe(0);
  });

  it("envia ao Voiceover Architect / Sentence Sync com as pausas como configuração, volta da revisão e entrega ao projeto e ao Sigma", async () => {
    const A = await makeActor("c");
    const { svc, voice } = setup();
    const project = (await withUser(h.db, A.userId, (tx) => tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Canal X", createdBy: A.userId }).returning()))[0]!;
    let s = await svc.create(A, { name: "Ep. 2", text: "Primeira frase aqui. Segunda frase aqui.\n\nTerceira frase.", language: "pt", style: "jornalistico", projectId: project.id, channelId: null, ideaId: null, source: "manual", sourceRef: null });
    s = await svc.patchSentence(A, s.id, { paragraph: 0, sentence: 1, pauseAfterMs: 800 });
    const r1 = await svc.sendToVoice(A, s.id, { target: "linked", applyPauses: true });
    expect(r1).toMatchObject({ created: true, segments: 3, pausesApplied: 1, pausesSkipped: 0 });
    let v = await voice.get(A, r1.voiceProjectId);
    expect(v.source).toBe("voicescript");
    expect(v.settings.style).toBe("informativo"); // estilo jornalístico → perfil de voz informativo
    expect(v.segments.map((x) => x.pauseAfterMs)).toEqual([null, 800, null]);
    expect(v.segments.every((x) => !/[<[]/.test(x.text))).toBe(true); // nenhuma marcação no texto
    const firstSeg = v.segments[0]!.id;

    // nova versão → mesma narração; frases idênticas mantêm o segmento
    s = await svc.saveVersion(A, s.id, { text: "Primeira frase aqui. Segunda frase aqui.\n\nTerceira frase, revisada.", label: "" });
    const r2 = await svc.sendToVoice(A, s.id, { target: "linked", applyPauses: true });
    expect(r2).toMatchObject({ voiceProjectId: r1.voiceProjectId, created: false });
    v = await voice.get(A, r1.voiceProjectId);
    expect(v.segments[0]!.id).toBe(firstSeg);
    expect(v.sourceRef).toBe(`voicescript:${s.id}:3`);

    // texto editado na narração volta como nova versão do roteiro
    await voice.patchSegment(A, v.segments[2]!.id, { text: "Terceira frase, ajustada na narração." });
    const back = await svc.fromVoice(A, r1.voiceProjectId);
    expect(back).toMatchObject({ scriptId: s.id, newVersion: 4 });
    expect((await svc.get(A, s.id)).current).toMatchObject({ kind: "voiceover" });
    expect((await svc.fromVoice(A, r1.voiceProjectId)).newVersion).toBeNull(); // sem mudança, sem versão

    // arquivo no projeto e registro no Sigma
    const saved = await svc.deliverToSigma(A, s.id);
    const pf = await withUser(h.db, A.userId, (tx) => tx.select().from(projectFiles).where(eq(projectFiles.fileId, saved.fileId)));
    expect(pf[0]!.projectId).toBe(project.id);
    expect(notes.at(-1)).toMatchObject({ projectId: project.id, type: "voicescript_ready" });
    expect(notes.at(-1)!.summary).toContain("Ep. 2");
    const noProject = await svc.create(A, { name: "Solto", text: "Uma frase.", language: "pt", style: "documental", projectId: null, channelId: null, ideaId: null, source: "manual", sourceRef: null });
    await expect(svc.saveToProject(A, noProject.id, "md")).rejects.toMatchObject({ code: "conflict" });
    void voiceSegments;
  });

  it("lista e importa origens: entregas aceitas do Sigma e briefings do Idea Studio", async () => {
    const A = await makeActor("d");
    const { svc } = setup();
    const ids = await withUser(h.db, A.userId, async (tx) => {
      const [project] = await tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Série", createdBy: A.userId }).returning();
      const [task] = await tx.insert(projectTasks).values({ projectId: project!.id, workspaceId: A.workspaceId, planVersion: 1, key: "t1", stageKey: "s1", title: "Texto de abertura", description: "", agentSlug: "seo-agent", priority: "medium", expectedOutput: "", qualityCriteria: [], position: 0 } as never).returning();
      const [res] = await tx.insert(taskResults).values({ taskId: task!.id, projectId: project!.id, workspaceId: A.workspaceId, attempt: 1, agentSlug: "seo-agent", status: "accepted", output: { summary: "ok", deliverable: "Texto entregue pelo agente. Segunda frase.", assumptions: [], openQuestions: [] } }).returning();
      const [idea] = await tx.insert(ideas).values({ workspaceId: A.workspaceId, createdBy: A.userId, title: "Ideia boa", facts: {} }).returning();
      await tx.insert(ideaBriefings).values({ ideaId: idea!.id, workspaceId: A.workspaceId, version: 1, status: "draft", source: "ai", data: { projectName: "Projeto ideia", coreIdea: "A ideia central.", objective: "Objetivo claro.", targetAudience: "", niche: "", format: "", visualStyle: "", narrativeStyle: "", estimatedDuration: "", references: [], requirements: [], constraints: [], attachments: [], notes: [] } });
      return { project: project!.id, result: res!.id, idea: idea!.id };
    });
    const src = await svc.sources(A);
    expect(src.find((x) => x.kind === "sigma")?.ref).toBe(`sigma:${ids.result}`);
    expect(src.find((x) => x.kind === "idea")?.ref).toBe(`idea:${ids.idea}`);
    expect(await svc.importSource(A, `sigma:${ids.result}`)).toMatchObject({ text: "Texto entregue pelo agente. Segunda frase.", source: "sigma", projectId: ids.project, name: "Texto de abertura" });
    expect(await svc.importSource(A, `idea:${ids.idea}`)).toMatchObject({ text: "A ideia central.\n\nObjetivo claro.", source: "idea", ideaId: ids.idea });
    const B = await makeActor("e");
    await expect(svc.importSource(B, `sigma:${ids.result}`)).rejects.toMatchObject({ code: "not_found" });
    await expect(svc.importSource(A, "x:1")).rejects.toMatchObject({ code: "validation_error" });
  });

  it("falha honesta sem Agent Core ou sem créditos (nenhuma proposta fictícia)", async () => {
    const A = await makeActor("f");
    const { voice } = setup();
    const svc = new VoiceScriptService({ db: h.db, voice, storage });
    const s = await svc.create(A, { name: "X", text: "Uma frase só.", language: "pt", style: "documental", projectId: null, channelId: null, ideaId: null, source: "manual", sourceRef: null });
    await expect(svc.adapt(A, s.id, { scope: { kind: "full" }, instructions: "" })).rejects.toMatchObject({ code: "unavailable" });
    await expect(svc.adapt(A, s.id, { scope: { kind: "paragraphs", indexes: [5] }, instructions: "" })).rejects.toMatchObject({ code: "unavailable" });
    const ai = new FakeProvider().on("voicescript.adapt", () => { throw new Error("falha do provedor"); });
    const { svc: s2 } = setup(ai);
    await expect(s2.adapt(A, s.id, { scope: { kind: "full" }, instructions: "" })).rejects.toMatchObject({ code: "unavailable" });
    expect((await s2.get(A, s.id)).proposal).toBeNull();
  });
});
