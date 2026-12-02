import { and, eq, ne } from "drizzle-orm";
import { AGENT_ACCESS_SLUG } from "@seo-master/contracts";
import { projects, ytaConnections, type Tx } from "@seo-master/db";

/*
 * YouTube Analytics no contexto dos agentes (Bloco 19).
 * Só entra quando: (1) o projeto está ligado a um canal da plataforma,
 * (2) esse canal tem uma conexão do YouTube Analytics, e (3) o dono liberou
 * o agente nas permissões da conexão. Receita só com permissão explícita.
 */

type Block = { views: number; engagedViews: number; minutes: number; netSubscribers: number; likes: number; comments: number; shares: number; revenue: number | null };
type Digest = {
  generatedAt: string; period: { from: string; to: string }; channel: string; currency: string; all: Block; long: Block; shorts: Block; published: number; reachAvailable: boolean;
  videos: { id: string; title: string; type: string; views: number; minutes: number; avgViewPct: number; avgViewDuration: number; subscribersGained: number; impressions: number | null; ctr: number | null }[];
};
const n = (v: number) => Math.round(v).toLocaleString("pt-BR");
const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);

export async function analyticsContextFor(tx: Tx, q: { workspaceId: string; projectId: string | null; agentSlug: string }): Promise<string | null> {
  const key = AGENT_ACCESS_SLUG[q.agentSlug];
  if (!key || !q.projectId) return null;
  const [p] = await tx.select({ channelId: projects.channelId }).from(projects).where(and(eq(projects.id, q.projectId), eq(projects.workspaceId, q.workspaceId)));
  if (!p?.channelId) return null;
  const conns = await tx.select().from(ytaConnections).where(and(eq(ytaConnections.workspaceId, q.workspaceId), eq(ytaConnections.channelId, p.channelId), ne(ytaConnections.status, "disconnected")));
  const out: string[] = [];
  for (const c of conns) {
    if (!(c.agentAccess as Record<string, boolean>)?.[key] || !c.agentDigest) continue;
    out.push(render(c.agentDigest as Digest, key, c.shareRevenue));
  }
  return out.length ? out.join("\n\n") : null;
}

function render(d: Digest, key: string, revenue: boolean) {
  const block = (label: string, b: Block) => `${label}: ${n(b.views)} visualizações (${n(b.engagedViews)} engajadas), ${n(b.minutes / 60)} horas assistidas, saldo de inscritos ${b.netSubscribers >= 0 ? "+" : ""}${n(b.netSubscribers)}, ${n(b.likes)} curtidas, ${n(b.comments)} comentários, ${n(b.shares)} compartilhamentos${revenue && b.revenue !== null ? `, receita estimada ${b.revenue.toFixed(2)} ${d.currency}` : ""}.`;
  const vid = (v: Digest["videos"][number], withReach: boolean) => `- “${v.title}” (${v.type === "SHORTS" ? "Short" : v.type === "LIVE_STREAM" ? "ao vivo" : "vídeo"}): ${n(v.views)} visualizações, ${v.avgViewPct.toFixed(0)}% assistido em média, ${Math.round(v.avgViewDuration)} s por visualização, +${n(v.subscribersGained)} inscritos na página${withReach && v.impressions !== null ? `, ${n(v.impressions)} impressões, CTR ${pct(v.ctr)}` : ""}`;
  const long = d.videos.filter((v) => v.type === "VIDEO_ON_DEMAND");
  const shorts = d.videos.filter((v) => v.type === "SHORTS");
  const head = `Dados oficiais do YouTube Analytics do canal “${d.channel}”, autorizados pelo dono do canal. Período: ${d.period.from} a ${d.period.to} (dados processados; atraso de 48–72 h). Trate como fatos medidos; não invente métricas além destas e não prometa resultados.`;
  const lines = [head];
  if (key === "sigma" || key === "research") {
    lines.push(block("Canal inteiro", d.all), block("Vídeos longos", d.long), block("Shorts (visualizações contam inícios/repetições)", d.shorts), `Publicados no período: ${d.published}.`);
    lines.push("Principais vídeos do período:", ...d.videos.slice(0, 5).map((v) => vid(v, false)));
  } else if (key === "seo") {
    lines.push(block("Vídeos longos", d.long), "Vídeos do período (mais vistos primeiro):", ...d.videos.slice(0, 12).map((v) => vid(v, d.reachAvailable)));
  } else if (key === "script") {
    const byRet = [...long].sort((x, y) => y.avgViewPct - x.avgViewPct);
    lines.push(block("Vídeos longos", d.long), "Maior retenção média:", ...byRet.slice(0, 4).map((v) => vid(v, false)), "Menor retenção média:", ...byRet.slice(-3).reverse().map((v) => vid(v, false)));
  } else if (key === "thumbnail") {
    if (!d.reachAvailable) lines.push("Impressões e CTR ainda não estão disponíveis para este canal (relatório de alcance do YouTube pendente).");
    else lines.push("Impressões e CTR por vídeo. A CTR depende de miniatura, título, público e local de exibição juntos: NÃO presuma que a miniatura causou o resultado.", ...d.videos.filter((v) => v.impressions !== null).slice(0, 12).map((v) => vid(v, true)));
  } else if (key === "shorts") {
    lines.push(block("Shorts (visualizações contam inícios/repetições; engajadas = critério anterior)", d.shorts), "Shorts do período:", ...shorts.slice(0, 10).map((v) => vid(v, false)));
  }
  return lines.join("\n");
}
