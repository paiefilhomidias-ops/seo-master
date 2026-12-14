import { REVIEW_CRITERIA, STYLE_WPM, type CriterionStatus, type ReviewCriterion, type ReviewIssue, type ReviewMetrics, type ReviewSentence, type ReviewSeverity, type ReviewStyle } from "@seo-master/contracts";
import { FRAME_S, alignScript, median, rangeStats, repeatedWords, sentencesFromWords, type Loudness, type ProbeInfo, type Signal, type Stats, type Word } from "./review-audio";

/**
 * Regras do Voiceover Review: transformam medições reais (sinal, loudness, transcrição × roteiro)
 * em apontamentos com tempo, categoria, gravidade, explicação e sugestão. Cada apontamento traz
 * a evidência medida. O que não pode ser medido fica em "não avaliado" — nunca vira conclusão.
 */

export type AnalysisInput = {
  probe: ProbeInfo;
  loud: Loudness;
  stats: Stats;
  sig: Signal;
  /** Palavras transcritas com tempos absolutos no arquivo; null = sem transcrição. */
  words: Word[] | null;
  /** Frases do roteiro (na ordem); null = sem roteiro. */
  script: string[] | null;
  /** Frases do Sentence Sync, paralelas a script (quando a análise é por frase). */
  segments: { id: string; number: number }[] | null;
  style: ReviewStyle;
  /** Por que não houve transcrição (para "não avaliado"). */
  noTranscriptReason: string | null;
};

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const ENDS = /[.!?…]["'”»)]*$/;

export function analyze(inp: AnalysisInput) {
  const { probe, loud, stats, sig, words } = inp;
  const dur = sig.durationSec || probe.durationSec;
  const issues: Omit<ReviewIssue, "id" | "aiSuggestion" | "alternativeText" | "status">[] = [];
  const add = (x: Omit<ReviewIssue, "id" | "aiSuggestion" | "alternativeText" | "status" | "global" | "sentence" | "segmentId" | "textRelated"> & Partial<Pick<ReviewIssue, "global" | "sentence" | "segmentId" | "textRelated">>) =>
    issues.push({ global: false, sentence: null, segmentId: null, textRelated: false, ...x, start: r2(Math.max(0, x.start)), end: r2(Math.min(dur, Math.max(x.start, x.end))) });

  /* ---------- Frases: alinhamento roteiro × transcrição ---------- */
  let sentences: ReviewSentence[] = [];
  let extraRuns: { start: number; end: number; text: string }[] = [];
  if (words && inp.script?.length) {
    const al = alignScript(inp.script, words);
    extraRuns = al.extraRuns;
    sentences = al.sentences.map((s) => ({ ...s, wpm: null, levelDb: null, f0Hz: null, pitchSpreadSemis: null, finalPitchSemis: null, segmentId: inp.segments?.[s.index]?.id ?? null, segmentNumber: inp.segments?.[s.index]?.number ?? null }));
  } else if (words?.length) {
    sentences = sentencesFromWords(words).map((s) => ({ ...s, wpm: null, levelDb: null, f0Hz: null, pitchSpreadSemis: null, finalPitchSemis: null, segmentId: null, segmentNumber: null }));
  } else if (inp.script?.length) {
    // Sem transcrição não há tempos por frase: o texto fica para consulta, sem medições.
    sentences = inp.script.map((text, index) => ({ index, text, start: null, end: null, heard: "", missing: [], extra: [], substituted: [], wer: 0, words: text.split(/\s+/).filter(Boolean).length, wpm: null, levelDb: null, f0Hz: null, pitchSpreadSemis: null, finalPitchSemis: null, segmentId: inp.segments?.[index]?.id ?? null, segmentNumber: inp.segments?.[index]?.number ?? null }));
  }
  for (const s of sentences) {
    if (s.start === null || s.end === null || s.end <= s.start) continue;
    const st = rangeStats(sig, s.start, s.end);
    const spoken = s.end - s.start;
    s.levelDb = st.levelDb;
    s.f0Hz = st.f0Hz;
    s.pitchSpreadSemis = st.pitchSpreadSemis;
    s.finalPitchSemis = st.finalPitchSemis;
    s.wpm = spoken >= 1 && s.words >= 4 ? Math.round(s.words / (spoken / 60)) : null;
  }
  const timed = sentences.filter((s) => s.start !== null && s.end !== null);
  const at = (s: ReviewSentence) => ({ sentence: s.index, segmentId: s.segmentId });
  const label = (s: ReviewSentence) => (s.segmentNumber ? `Frase ${s.segmentNumber}` : `Frase ${s.index + 1}`);

  /* ---------- Ritmo e velocidade ---------- */
  const wpms = timed.map((s) => s.wpm).filter((x): x is number => x !== null);
  const medWpm = median(wpms);
  for (const s of timed) {
    if (!s.wpm || !medWpm) continue;
    const r = s.wpm / medWpm;
    if (r > 1.25 || r < 0.75) {
      const fast = r > 1;
      add({ ...at(s), category: "ritmo", severity: r > 1.4 || r < 0.6 ? "alta" : "média", start: s.start!, end: s.end!, textRelated: fast && s.words > 22,
        title: `${label(s)} ${fast ? "mais rápida" : "mais lenta"} que o restante`,
        explanation: `${s.wpm} palavras/min nesta frase contra a mediana de ${medWpm} na narração (${Math.round(Math.abs(r - 1) * 100)}% ${fast ? "acima" : "abaixo"}).`,
        suggestion: fast ? "Gere a frase novamente com velocidade menor ou divida-a em duas frases mais curtas." : "Gere a frase novamente com velocidade um pouco maior ou corte palavras desnecessárias.",
        evidence: { "palavras/min": s.wpm, "mediana": medWpm } });
    }
  }
  const speechSec = sig.speech.reduce((n, r) => n + (r.end - r.start), 0);
  const nWords = words ? words.length : null;
  const totalSpan = words?.length ? words.at(-1)!.end - words[0]!.start : null;
  const wpm = nWords && totalSpan && totalSpan > 3 ? Math.round(nWords / (totalSpan / 60)) : null;
  const articulation = nWords && speechSec > 1 ? r2(nWords / speechSec) : null;
  if (wpm && (wpm > 200 || wpm < 95)) {
    add({ category: "ritmo", severity: wpm > 220 || wpm < 80 ? "alta" : "média", start: 0, end: dur, global: true,
      title: wpm > 200 ? "Narração rápida demais" : "Narração lenta demais",
      explanation: `${wpm} palavras/min em toda a narração (faixa confortável para narração: cerca de 130–180).`,
      suggestion: wpm > 200 ? "Reduza a velocidade da voz ou aumente as pausas entre frases." : "Aumente a velocidade da voz ou reduza pausas longas.",
      evidence: { "palavras/min": wpm } });
  }

  /* ---------- Pausas ---------- */
  const inner = sig.silences.filter((x) => x.start > 0.05 && x.end < dur - 0.05);
  const lead = sig.silences[0] && sig.silences[0].start <= 0.03 ? sig.silences[0].end : 0;
  const tailS = sig.silences.at(-1);
  const trail = tailS && tailS.end >= dur - 0.03 ? dur - tailS.start : 0;
  for (const s of timed) {
    for (const p of inner) {
      if (p.start <= s.start! + 0.05 || p.end >= s.end! - 0.05) continue;
      const len = p.end - p.start;
      if (len < 0.7) continue;
      add({ ...at(s), category: "pausas", severity: len >= 1.5 ? "alta" : "média", start: p.start - 0.3, end: p.end + 0.3, textRelated: true,
        title: `Pausa de ${r1(len)} s no meio da ${label(s).toLowerCase()}`,
        explanation: `Silêncio de ${r1(len)} s em ${fmt(p.start)} dentro de uma frase quebra a continuidade da leitura.`,
        suggestion: "Gere a frase novamente; se a pausa vier de uma vírgula ou quebra no texto, reescreva o trecho para ser lido de uma vez.",
        evidence: { "pausa (s)": r1(len), "em (s)": r1(p.start) } });
    }
  }
  for (let k = 1; k < timed.length; k++) {
    const a = timed[k - 1]!, b = timed[k]!;
    const gap = b.start! - a.end!;
    if (gap < 0.12 && ENDS.test(a.text.trim())) {
      add({ ...at(b), category: "pausas", severity: "baixa", start: a.end! - 0.4, end: b.start! + 0.4,
        title: `Sem respiro entre ${label(a).toLowerCase()} e a seguinte`,
        explanation: `Só ${Math.round(Math.max(0, gap) * 1000)} ms entre o fim de uma frase e o início da próxima.`,
        suggestion: inp.segments ? "Aumente a pausa depois da frase no Sentence Sync (300–600 ms costuma soar natural)." : "Insira uma pausa curta (300–600 ms) entre as frases.",
        evidence: { "intervalo (ms)": Math.round(Math.max(0, gap) * 1000) } });
    } else if (gap > 2.5) {
      add({ ...at(b), category: "pausas", severity: gap > 4 ? "média" : "baixa", start: a.end!, end: b.start!,
        title: `Pausa longa de ${r1(gap)} s antes da ${label(b).toLowerCase()}`,
        explanation: `Intervalo de ${r1(gap)} s sem fala entre duas frases.`,
        suggestion: "Reduza a pausa, a menos que ela seja intencional (mudança de bloco ou efeito).",
        evidence: { "pausa (s)": r1(gap) } });
    }
  }
  if (!timed.length) {
    for (const p of inner) if (p.end - p.start > 2.5) add({ category: "pausas", severity: "baixa", start: p.start, end: p.end, title: `Silêncio de ${r1(p.end - p.start)} s`, explanation: `Trecho sem fala em ${fmt(p.start)}.`, suggestion: "Confirme se a pausa é intencional; se não for, encurte-a.", evidence: { "pausa (s)": r1(p.end - p.start) } });
  }
  if (lead > 1.5 || trail > 2) add({ category: "pausas", severity: "baixa", start: lead > 1.5 ? 0 : dur - trail, end: lead > 1.5 ? lead : dur, title: "Silêncio longo nas pontas", explanation: `${r1(lead)} s de silêncio no início e ${r1(trail)} s no fim.`, suggestion: "Apare o silêncio das pontas (no Sentence Sync, ative “aparar silêncios” na montagem).", evidence: { "início (s)": r1(lead), "fim (s)": r1(trail) } });

  /* ---------- Pronúncia, articulação e fluidez (transcrição) ---------- */
  for (const s of timed) {
    const diffs = s.substituted.length + s.missing.length;
    if (!diffs || !inp.script) continue;
    const sev: ReviewSeverity = s.wer >= 0.3 ? "alta" : s.wer >= 0.1 ? "média" : "baixa";
    const parts = [
      s.substituted.length ? `ouvido diferente: ${s.substituted.slice(0, 5).map((x) => `“${x.expected}” → “${x.heard}”`).join(", ")}` : "",
      s.missing.length ? `não reconhecido: ${s.missing.slice(0, 6).map((x) => `“${x}”`).join(", ")}` : "",
    ].filter(Boolean);
    add({ ...at(s), category: "pronuncia", severity: sev, start: s.start!, end: s.end!, textRelated: true,
      title: `${label(s)}: palavras não reconhecidas como escritas`,
      explanation: `A transcrição desta frase difere do roteiro em ${Math.round(s.wer * 100)}% das palavras (${parts.join("; ")}).`,
      suggestion: "Gere a frase novamente; se persistir, escreva nomes, siglas e números como devem ser falados (ex.: por extenso) no VoiceScript.",
      evidence: { "diferença": `${Math.round(s.wer * 100)}%`, "palavras": s.words } });
  }
  const reps = words ? repeatedWords(words, inp.script?.join(" ") ?? null) : [];
  for (const rp of reps) {
    const s = timed.find((x) => x.start! <= rp.start && x.end! >= rp.end);
    add({ ...(s ? at(s) : {}), category: "fluidez", severity: "média", start: rp.start - 0.2, end: rp.end + 0.2, textRelated: false,
      title: `Repetição de “${rp.word}”`, explanation: `A palavra “${rp.word}” foi ouvida duas vezes seguidas, e isso não está no roteiro.`,
      suggestion: "Gere o trecho novamente; repetições desse tipo costumam ser falhas de geração ou de leitura.", evidence: { "em (s)": r1(rp.start) } });
  }
  if (inp.script) {
    for (const s of timed) {
      if (s.extra.length >= 2 && s.extra.length / Math.max(1, s.words) >= 0.15) add({ ...at(s), category: "fluidez", severity: "baixa", start: s.start!, end: s.end!, textRelated: false, title: `${label(s)}: palavras a mais`, explanation: `Ouvido além do roteiro: ${s.extra.slice(0, 6).map((x) => `“${x}”`).join(", ")}.`, suggestion: "Confirme se o áudio corresponde ao roteiro atual; se não, gere a frase novamente.", evidence: { "extras": s.extra.length } });
    }
    const words0 = sentences.reduce((n, s) => n + s.words, 0);
    const missing = sentences.reduce((n, s) => n + s.missing.length, 0);
    if (words && words0 > 8 && missing / words0 > 0.25 && timed.length) add({ category: "articulacao", severity: "alta", start: 0, end: dur, global: true, title: "Grande parte do roteiro não foi reconhecida", explanation: `${Math.round((missing / words0) * 100)}% das palavras do roteiro não aparecem na transcrição. O áudio pode não corresponder ao roteiro informado ou estar pouco inteligível.`, suggestion: "Confira se o roteiro associado é o deste áudio; se for, gere novamente os trechos indicados.", evidence: { "não reconhecidas": `${Math.round((missing / words0) * 100)}%` } });
  }

  /* ---------- Variação vocal e entonação (altura da voz medida) ---------- */
  for (const s of timed) {
    if (s.pitchSpreadSemis !== null && s.pitchSpreadSemis < 2 && s.end! - s.start! >= 2.5) add({ ...at(s), category: "variacao", severity: "baixa", start: s.start!, end: s.end!, title: `${label(s)} com pouca variação de altura`, explanation: `A altura da voz variou só ${s.pitchSpreadSemis} semitons nesta frase (medido na voz; abaixo de ~2 costuma soar monótono).`, suggestion: "Aumente a expressividade da voz (estilo/estabilidade) ou reescreva com ênfase em palavras-chave.", evidence: { "variação (semitons)": s.pitchSpreadSemis } });
    if (/\?["'”»)]*$/.test(s.text.trim()) && s.finalPitchSemis !== null && s.finalPitchSemis <= 0) add({ ...at(s), category: "entonacao", severity: "média", start: Math.max(s.start!, s.end! - 1.5), end: s.end!, title: `${label(s)}: pergunta termina sem subida`, explanation: `A altura no final da pergunta ficou ${Math.abs(s.finalPitchSemis)} semitons abaixo da média da frase; perguntas costumam terminar subindo.`, suggestion: "Gere a frase novamente; se persistir, reescreva a pergunta de forma mais direta ou mova a pergunta para o fim da frase.", textRelated: true, evidence: { "final (semitons)": s.finalPitchSemis } });
  }

  /* ---------- Consistência entre frases ---------- */
  const lvls = timed.map((s) => s.levelDb).filter((x): x is number => x !== null);
  const medLvl = median(lvls);
  const f0s = timed.map((s) => s.f0Hz).filter((x): x is number => x !== null);
  const medF0 = median(f0s);
  for (const s of timed) {
    if (medLvl !== null && s.levelDb !== null && Math.abs(s.levelDb - medLvl) > 4) add({ ...at(s), category: "consistencia", severity: Math.abs(s.levelDb - medLvl) > 6 ? "alta" : "média", start: s.start!, end: s.end!, title: `${label(s)} ${s.levelDb > medLvl ? "mais alta" : "mais baixa"} que as demais`, explanation: `Nível de ${s.levelDb} dBFS contra a mediana de ${medLvl} dBFS (diferença de ${r1(Math.abs(s.levelDb - medLvl))} dB).`, suggestion: "Gere a frase novamente com as mesmas configurações das demais ou normalize o volume na montagem.", evidence: { "nível (dBFS)": s.levelDb, "mediana": medLvl } });
    if (medF0 && s.f0Hz && Math.abs(12 * Math.log2(s.f0Hz / medF0)) > 4) add({ ...at(s), category: "consistencia", severity: "média", start: s.start!, end: s.end!, title: `${label(s)} com altura de voz diferente`, explanation: `Altura média de ${s.f0Hz} Hz contra ${Math.round(medF0)} Hz no restante (${r1(Math.abs(12 * Math.log2(s.f0Hz / medF0)))} semitons) — pode indicar outra voz ou configuração.`, suggestion: "Confira a voz e as configurações desta frase e gere-a novamente.", evidence: { "F0 (Hz)": s.f0Hz, "mediana (Hz)": Math.round(medF0) } });
  }

  /* ---------- Cortes e interrupções ---------- */
  const fd = sig.frameDb;
  const n = fd.length;
  const sp = sig.speechLevelDb ?? -30;
  if (n > 5 && fd[0]! > sp - 8 && lead < 0.03) add({ category: "cortes", severity: "média", start: 0, end: Math.min(dur, 1), title: "O áudio começa já com fala", explanation: "Não há silêncio antes da primeira palavra; o início pode ter sido cortado.", suggestion: "Confira o começo; se faltar parte da palavra, gere novamente ou exporte com margem inicial.", evidence: { "nível inicial (dBFS)": r1(fd[0]!) } });
  if (n > 5 && fd[n - 1]! > sp - 8 && trail < 0.03) add({ category: "cortes", severity: "alta", start: Math.max(0, dur - 1.5), end: dur, title: "O áudio termina no meio da fala", explanation: "O arquivo acaba com a voz em nível de fala, sem silêncio final: a última palavra pode ter sido cortada.", suggestion: "Gere novamente o trecho final ou exporte de novo sem cortar o fim.", evidence: { "nível final (dBFS)": r1(fd[n - 1]!) } });
  for (const d of sig.digitalSilence) {
    const a = Math.floor(d.start / FRAME_S) - 1, b = Math.ceil(d.end / FRAME_S);
    if (a < 0 || b >= n) continue;
    const short = d.end - d.start <= 0.12;
    if (short && fd[a]! > sp - 8 && fd[b]! > sp - 8) add({ category: "cortes", severity: "alta", start: d.start - 0.4, end: d.end + 0.4, title: "Interrupção no meio da fala", explanation: `${Math.round((d.end - d.start) * 1000)} ms de silêncio absoluto em ${fmt(d.start)} entre trechos com voz: típico de falha de edição ou de transmissão.`, suggestion: "Gere novamente o trecho afetado.", evidence: { "falha (ms)": Math.round((d.end - d.start) * 1000) } });
    else if (!short && fd[a]! > sp - 6) add({ category: "cortes", severity: "média", start: d.start - 0.5, end: d.start + 0.3, title: "Fim abrupto de trecho", explanation: `A voz passa de nível de fala para silêncio absoluto em menos de 20 ms em ${fmt(d.start)}, sem decaimento natural.`, suggestion: "Confira se a palavra foi cortada; aplique um fade curto na edição ou gere novamente.", evidence: { "nível antes (dBFS)": r1(fd[a]!) } });
  }

  /* ---------- Qualidade técnica ---------- */
  const T = (x: Omit<Parameters<typeof add>[0], "category" | "start" | "end" | "global">) => add({ ...x, category: "tecnica", start: 0, end: dur, global: true });
  if (loud.integratedLufs !== null && (loud.integratedLufs < -20 || loud.integratedLufs > -12)) T({ severity: loud.integratedLufs < -24 || loud.integratedLufs > -10 ? "alta" : "média", title: loud.integratedLufs < -20 ? "Volume geral baixo" : "Volume geral alto", explanation: `Loudness integrado de ${loud.integratedLufs} LUFS (EBU R128). Para vídeo online, uma referência comum é entre -16 e -14 LUFS.`, suggestion: "Normalize o loudness da narração antes da mixagem final.", evidence: { LUFS: loud.integratedLufs } });
  const clipped = stats.peakDb !== null && stats.peakDb >= -0.1 && ((stats.peakCount ?? 0) >= 20 || (stats.flatFactor ?? 0) > 0);
  if (clipped) T({ severity: "alta", title: "Saturação (clipping)", explanation: `O sinal atinge 0 dBFS em ${stats.peakCount ?? "várias"} amostras: há distorção por saturação.`, suggestion: "Gere novamente ou reduza o ganho na origem; normalizar depois não remove a distorção.", evidence: { "pico (dBFS)": r1(stats.peakDb!), "amostras no pico": stats.peakCount ?? 0 } });
  else if (loud.truePeakDbtp !== null && loud.truePeakDbtp > -1) T({ severity: "baixa", title: "Pico muito próximo do limite", explanation: `True peak de ${loud.truePeakDbtp} dBTP; plataformas recomendam no máximo -1 dBTP para evitar distorção após a compressão.`, suggestion: "Aplique um limitador com teto de -1 dBTP.", evidence: { dBTP: loud.truePeakDbtp } });
  if (sig.noiseFloorDb !== null && sig.noiseFloorDb > -55) T({ severity: sig.noiseFloorDb > -45 ? "alta" : "média", title: "Ruído de fundo audível", explanation: `Nível medido nos silêncios: ${sig.noiseFloorDb} dBFS (em narração limpa costuma ficar abaixo de -60).`, suggestion: "Grave em ambiente mais silencioso ou aplique redução de ruído antes da mixagem.", evidence: { "ruído (dBFS)": sig.noiseFloorDb } });
  const snr = sig.noiseFloorDb !== null && sig.speechLevelDb !== null ? r1(sig.speechLevelDb - sig.noiseFloorDb) : null;
  if (snr !== null && snr < 25 && !(sig.noiseFloorDb! > -55)) T({ severity: "média", title: "Pouca separação entre voz e fundo", explanation: `Relação voz/ruído de ${snr} dB.`, suggestion: "Reduza o ruído de fundo ou aumente o nível da voz na gravação.", evidence: { "voz/ruído (dB)": snr } });
  if (probe.sampleRate && probe.sampleRate < 22_050) T({ severity: "média", title: "Taxa de amostragem baixa", explanation: `${probe.sampleRate} Hz limita a nitidez da voz (o comum é 44,1 ou 48 kHz).`, suggestion: "Exporte ou gere o áudio em 44,1 kHz ou mais.", evidence: { Hz: probe.sampleRate } });
  if (probe.bitRate && probe.bitRate < 64_000 && !/pcm|flac/.test(probe.codec)) T({ severity: "baixa", title: "Compressão forte", explanation: `Taxa de ${Math.round(probe.bitRate / 1000)} kbps em ${probe.codec}; pode gerar artefatos audíveis.`, suggestion: "Use 128 kbps ou mais (MP3/AAC).", evidence: { kbps: Math.round(probe.bitRate / 1000) } });
  if (stats.dcOffset !== null && Math.abs(stats.dcOffset) > 0.01) T({ severity: "baixa", title: "Deslocamento DC", explanation: `Componente contínua de ${r2(stats.dcOffset)} no sinal.`, suggestion: "Aplique um filtro passa-altas (ex.: 20–80 Hz).", evidence: { DC: r2(stats.dcOffset) } });

  /* ---------- Adequação ao estilo (referência prática de velocidade) ---------- */
  if (inp.style !== "nao_definido" && wpm) {
    const [lo, hi] = STYLE_WPM[inp.style];
    if (wpm < lo * 0.9 || wpm > hi * 1.1) add({ category: "estilo", severity: "baixa", start: 0, end: dur, global: true, title: `Velocidade fora da referência do estilo`, explanation: `${wpm} palavras/min; a referência prática para este estilo é ${lo}–${hi}. É uma orientação, não uma regra.`, suggestion: wpm > hi ? "Reduza a velocidade da voz ou aumente as pausas." : "Aumente um pouco a velocidade ou reduza as pausas.", evidence: { "palavras/min": wpm, faixa: `${lo}–${hi}` } });
  }

  /* ---------- Métricas, critérios e "não avaliado" ---------- */
  const order: Record<ReviewSeverity, number> = { alta: 0, média: 1, baixa: 2 };
  const sorted = issues.sort((a, b) => a.start - b.start || order[a.severity] - order[b.severity]).map((x, k) => ({ ...x, id: `i${k + 1}`, aiSuggestion: null, alternativeText: null, status: "open" as const }));
  const pauseLens = inner.map((p) => p.end - p.start);
  const hz = Array.from(sig.f0).filter((v) => v > 0);
  const medHz = median(hz);
  const st = medHz ? hz.map((h) => 12 * Math.log2(h / medHz)).sort((a, b) => a - b) : [];
  const scriptWords = sentences.reduce((n, s) => n + s.words, 0);
  const metrics: ReviewMetrics = {
    durationSec: r2(dur), codec: probe.codec, format: probe.format, sampleRate: probe.sampleRate, channels: probe.channels, bitRate: probe.bitRate,
    integratedLufs: loud.integratedLufs, truePeakDbtp: loud.truePeakDbtp, lraLu: loud.lraLu,
    peakDb: stats.peakDb === null ? null : r1(stats.peakDb), clippedSamples: clipped ? (stats.peakCount ?? null) : 0, dcOffset: stats.dcOffset,
    noiseFloorDb: sig.noiseFloorDb, speechLevelDb: sig.speechLevelDb, snrDb: snr,
    speechSec: r1(speechSec), leadingSilenceSec: r2(lead), trailingSilenceSec: r2(trail), pauses: inner.length, longPauses: pauseLens.filter((x) => x >= 1).length, meanPauseSec: pauseLens.length ? r2(pauseLens.reduce((a, b) => a + b, 0) / pauseLens.length) : null,
    words: nWords, wpm, articulationWps: articulation,
    f0Hz: medHz ? Math.round(medHz) : null, pitchSpreadSemis: st.length >= 30 ? r1(st[Math.floor(st.length * 0.9)]! - st[Math.floor(st.length * 0.1)]!) : null,
    scriptMatch: words && inp.script && scriptWords ? r2(1 - sentences.reduce((n, s) => n + s.missing.length + s.substituted.length, 0) / scriptWords) : null,
  };
  const noStt = inp.noTranscriptReason;
  const notEvaluated: { aspect: string; reason: string }[] = [
    { aspect: REVIEW_CRITERIA.naturalidade, reason: "Exige avaliação perceptiva por um modelo especializado em áudio, que não está integrado. O sistema mede ritmo, pausas, altura da voz e consistência, mas não afirma se a voz “soa natural”: ouça os trechos apontados." },
  ];
  if (noStt) notEvaluated.push({ aspect: "Pronúncia, articulação, fluidez por palavra e ritmo por frase", reason: noStt });
  else if (!inp.script) notEvaluated.push({ aspect: "Comparação com o roteiro", reason: "Nenhum roteiro associado: a transcrição é mostrada, mas não há texto esperado para conferir palavras não reconhecidas." });
  if (inp.style === "nao_definido") notEvaluated.push({ aspect: REVIEW_CRITERIA.estilo, reason: "Nenhum estilo de narração escolhido para comparar." });
  if (!hz.length) notEvaluated.push({ aspect: "Variação vocal e entonação", reason: "Não foi possível medir a altura da voz (F0) neste áudio." });

  const byCat = (c: ReviewCriterion) => sorted.filter((x) => x.category === c);
  const state = (c: ReviewCriterion, evaluable: boolean, basis: string): CriterionStatus => {
    const xs = byCat(c);
    return { key: c, label: REVIEW_CRITERIA[c], state: !evaluable ? "nao_avaliado" : xs.some((x) => x.severity === "alta") ? "problema" : xs.length ? "atencao" : "ok", basis: !evaluable ? basis : xs.length ? `${xs.length} apontamento(s). ${basis}` : basis };
  };
  const hasWords = Boolean(words?.length);
  const criteria: CriterionStatus[] = [
    state("naturalidade", false, "Não avaliado: exige análise perceptiva não integrada."),
    state("fluidez", hasWords || inner.length > 0, hasWords ? "Repetições e palavras a mais na transcrição." : "Sem transcrição: só pausas medidas no sinal."),
    state("ritmo", Boolean(wpm || wpms.length), wpm ? `${wpm} palavras/min em média.` : "Sem transcrição não há contagem de palavras."),
    state("pausas", true, `${inner.length} pausa(s) internas medidas no sinal${metrics.meanPauseSec ? `, média de ${metrics.meanPauseSec} s` : ""}.`),
    state("entonacao", hz.length > 0 && timed.length > 0, "Final das perguntas pela altura da voz (F0)."),
    state("pronuncia", hasWords && Boolean(inp.script), metrics.scriptMatch !== null ? `${Math.round(metrics.scriptMatch * 100)}% das palavras do roteiro reconhecidas como escritas.` : "Exige transcrição e roteiro associado."),
    state("articulacao", hasWords && Boolean(inp.script), "Inteligibilidade estimada pela transcrição automática."),
    state("variacao", hz.length > 0, metrics.pitchSpreadSemis !== null ? `Variação de altura de ${metrics.pitchSpreadSemis} semitons na narração.` : "Altura da voz medida por quadro."),
    state("consistencia", timed.length > 1, "Nível e altura de cada frase comparados à mediana."),
    state("estilo", inp.style !== "nao_definido" && Boolean(wpm), wpm && inp.style !== "nao_definido" ? `Referência prática: ${STYLE_WPM[inp.style].join("–")} palavras/min.` : "Requer estilo escolhido e transcrição."),
    state("cortes", true, "Início, fim e silêncios absolutos no meio da fala."),
    state("tecnica", true, `Loudness ${loud.integratedLufs ?? "—"} LUFS, true peak ${loud.truePeakDbtp ?? "—"} dBTP, ruído ${sig.noiseFloorDb ?? "—"} dBFS.`),
  ];
  return { metrics, sentences, issues: sorted, criteria, notEvaluated, extraRuns };
}

/** Resumo sem IA (quando o Agent Core não está disponível): só contagens e fatos medidos. */
export function automaticOverview(issues: ReviewIssue[], criteria: CriterionStatus[], m: ReviewMetrics) {
  const high = issues.filter((i) => i.severity === "alta").length;
  const ok = criteria.filter((c) => c.state === "ok").map((c) => c.label.toLowerCase());
  const bad = criteria.filter((c) => c.state === "problema").map((c) => c.label.toLowerCase());
  return {
    overview: `${issues.length} ponto(s) de atenção em ${Math.round(m.durationSec)} s de áudio${high ? `, ${high} de importância alta` : ""}.${bad.length ? ` Problemas em: ${bad.join(", ")}.` : ""}${ok.length ? ` Sem apontamentos em: ${ok.join(", ")}.` : ""}`,
    positives: criteria.filter((c) => c.state === "ok").slice(0, 5).map((c) => ({ text: `${c.label}: nenhum problema encontrado.`, basis: c.basis })),
    priorities: issues.filter((i) => i.severity === "alta").slice(0, 5).map((i) => ({ text: `${i.title} — ${i.suggestion}`, issueIds: [i.id] })),
  };
}
