/**
 * SOMENTE PARA TESTES: simula as respostas da YouTube Data API v3 (mesmo
 * formato JSON oficial) para testes automatizados e E2E. Nunca é usado em
 * produção — o app usa a API real com YOUTUBE_API_KEY.
 */
export type FakeYtVideo = { id: string; title: string; publishedAt: string; duration: string; views: number; likes?: number; comments?: number; tags?: string[] };
export type FakeYtChannel = { id: string; handle: string; title: string; description: string; subscribers: number | null; views: number; videos: FakeYtVideo[] };

export class FakeYouTube {
  readonly calls: string[] = [];
  quotaExceeded = false;
  constructor(readonly channels: FakeYtChannel[]) {}

  private ch(id: string) {
    return this.channels.find((c) => c.id === id);
  }
  private rawChannel(c: FakeYtChannel) {
    return {
      id: c.id,
      snippet: { title: c.title, description: c.description, customUrl: c.handle, country: "BR", publishedAt: "2020-01-01T00:00:00Z", thumbnails: { medium: { url: `https://yt3.ggpht.com/${c.id}` } } },
      statistics: { subscriberCount: String(c.subscribers ?? 0), hiddenSubscriberCount: c.subscribers === null, viewCount: String(c.views), videoCount: String(c.videos.length) },
      contentDetails: { relatedPlaylists: { uploads: `UU${c.id.slice(2)}` } },
    };
  }

  readonly fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    const path = url.pathname.split("/").pop()!;
    const q = url.searchParams;
    this.calls.push(path);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (this.quotaExceeded) return json({ error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded" }] } }, 403);
    if (path === "channels") {
      const handle = q.get("forHandle");
      const ids = handle ? this.channels.filter((c) => c.handle.toLowerCase() === handle.toLowerCase()).map((c) => c.id) : (q.get("id") ?? "").split(",");
      return json({ items: ids.map((id) => this.ch(id)).filter(Boolean).map((c) => this.rawChannel(c!)) });
    }
    if (path === "playlistItems") {
      const c = this.ch(`UC${(q.get("playlistId") ?? "").slice(2)}`);
      if (!c) return json({ error: { code: 404, message: "playlistNotFound", errors: [{ reason: "playlistNotFound" }] } }, 404);
      const all = [...c.videos].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
      const start = Number(q.get("pageToken") ?? 0);
      const page = all.slice(start, start + 50);
      return json({ items: page.map((v) => ({ contentDetails: { videoId: v.id } })), ...(start + 50 < all.length ? { nextPageToken: String(start + 50) } : {}) });
    }
    if (path === "videos") {
      const ids = (q.get("id") ?? "").split(",");
      const items = this.channels.flatMap((c) => c.videos).filter((v) => ids.includes(v.id));
      return json({ items: items.map((v) => ({ id: v.id, snippet: { title: v.title, description: "", tags: v.tags ?? [], publishedAt: v.publishedAt, liveBroadcastContent: "none", thumbnails: { high: { url: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` } } }, statistics: { viewCount: String(v.views), likeCount: String(v.likes ?? 0), commentCount: String(v.comments ?? 0) }, contentDetails: { duration: v.duration } })) });
    }
    if (path === "search") {
      if (q.get("type") === "channel") {
        const term = (q.get("q") ?? "").toLowerCase().split(/\s+/);
        return json({ items: this.channels.filter((c) => term.some((t) => t.length > 2 && `${c.title} ${c.description}`.toLowerCase().includes(t))).map((c) => ({ id: { channelId: c.id } })) });
      }
      const c = this.ch(q.get("channelId") ?? "");
      return json({ items: [...(c?.videos ?? [])].sort((a, b) => b.views - a.views).slice(0, Number(q.get("maxResults") ?? 25)).map((v) => ({ id: { videoId: v.id } })) });
    }
    return json({ error: { code: 404, message: "notFound" } }, 404);
  }) as unknown as typeof fetch;

  /** Miniaturas públicas simuladas (PNG 1×1). */
  readonly imageFetch = (async () => new Response(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"), { headers: { "content-type": "image/png" } })) as unknown as typeof fetch;
}

/** Canais de exemplo determinísticos para testes (datas relativas a `now`). */
export function sampleChannels(now = Date.now()): FakeYtChannel[] {
  const d = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const mk = (prefix: string, items: [string, number, number, string][]) => items.map(([title, days, views, duration], i) => ({ id: `${prefix}${String(i).padStart(9, "0")}`, title, publishedAt: d(days), views, duration, likes: Math.round(views / 30), comments: Math.round(views / 300), tags: ["finanças"] }));
  return [
    {
      id: "UC" + "a".repeat(22), handle: "@financasclaras", title: "Finanças Claras", description: "Finanças pessoais simples para iniciantes.", subscribers: 120_000, views: 9_000_000,
      videos: mk("vidA", [
        ["5 erros que te deixam sem dinheiro no fim do mês", 2, 80_000, "PT12M10S"], ["Como montar sua reserva de emergência em 2026", 6, 45_000, "PT15M"], ["Tesouro Direto: guia completo para iniciantes", 10, 60_000, "PT22M"],
        ["Planilha de gastos: 3 passos simples", 14, 30_000, "PT9M"], ["Dica rápida de economia", 15, 12_000, "PT45S"], ["Por que você não consegue guardar dinheiro?", 21, 95_000, "PT11M"],
        ["7 hábitos financeiros que mudaram minha vida", 28, 120_000, "PT13M"], ["Cartão de crédito: vilão ou aliado?", 35, 40_000, "PT10M"],
      ]),
    },
    {
      id: "UC" + "b".repeat(22), handle: "@investebem", title: "Investe Bem", description: "Investimentos e finanças para jovens.", subscribers: null, views: 3_000_000,
      videos: mk("vidB", [
        ["CDB ou Tesouro? A resposta definitiva", 4, 22_000, "PT18M"], ["Investi R$100 por mês durante 1 ano", 12, 70_000, "PT16M"], ["Ações para iniciantes: por onde começar", 25, 15_000, "PT25M"],
        ["Short: o que é CDI", 26, 9_000, "PT50S"],
      ]),
    },
    {
      id: "UC" + "c".repeat(22), handle: "@meucanal", title: "Meu Canal de Finanças", description: "Canal do usuário.", subscribers: 8_000, views: 400_000,
      videos: mk("vidC", [["Orçamento do zero", 5, 3_000, "PT14M"], ["Como sair das dívidas", 19, 5_000, "PT12M"], ["Investir com pouco dinheiro", 33, 2_500, "PT16M"]]),
    },
  ];
}
