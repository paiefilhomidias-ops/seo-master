import { YT_UNITS } from "@seo-master/contracts";

/*
 * YouTube Data API v3 (oficial) — somente dados PÚBLICOS, com chave de API no
 * servidor. Cada chamada informa o custo oficial em unidades de cota, para o
 * controle de consumo do SpySEO.
 */

export class YouTubeError extends Error {
  constructor(message: string, readonly code: "unconfigured" | "not_found" | "quota" | "invalid" | "unavailable") {
    super(message);
  }
}
export type YtChannel = { id: string; title: string; handle: string | null; description: string; country: string | null; publishedAt: string | null; thumbnailUrl: string | null; uploads: string | null; subscribers: number | null; views: number | null; videoCount: number | null };
export type YtVideo = { id: string; title: string; description: string; tags: string[]; publishedAt: string | null; durationSec: number | null; thumbnailUrl: string | null; liveBroadcast: string | null; views: number | null; likes: number | null; comments: number | null };

const num = (v: unknown) => (v === undefined || v === null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
/** ISO 8601 (PT1H2M3S) → segundos. */
export function isoDuration(s: string | undefined | null) {
  const m = s?.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return null;
  return (Number(m[1] ?? 0) * 86_400) + Number(m[2] ?? 0) * 3_600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}
/** Aceita @handle, ID (UC…) ou endereço do canal. */
export function parseChannelRef(input: string): { handle?: string; id?: string } | null {
  const v = input.trim();
  const url = v.match(/youtube\.com\/(?:(@[\w.-]+)|channel\/(UC[\w-]{22}))/i);
  if (url) return url[1] ? { handle: url[1] } : { id: url[2] };
  if (/^UC[\w-]{22}$/.test(v)) return { id: v };
  if (/^@?[\w.-]{3,100}$/.test(v)) return { handle: v.startsWith("@") ? v : `@${v}` };
  return null;
}

export class YouTubePublicClient {
  constructor(private readonly opts: { apiKey?: string; fetch?: typeof fetch; baseUrl?: string } = {}) {}
  get configured() {
    return Boolean(this.opts.apiKey);
  }

  private async get(path: string, params: Record<string, string>) {
    if (!this.configured) throw new YouTubeError("A YouTube Data API não está configurada neste ambiente (YOUTUBE_API_KEY ausente).", "unconfigured");
    const url = new URL(`${this.opts.baseUrl ?? "https://www.googleapis.com/youtube/v3"}/${path}`);
    for (const [k, v] of Object.entries({ ...params, key: this.opts.apiKey! })) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await (this.opts.fetch ?? fetch)(url, { signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new YouTubeError("Não foi possível acessar a YouTube Data API agora.", "unavailable");
    }
    const body = (await res.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] }; items?: unknown[]; nextPageToken?: string } | null;
    if (!res.ok) {
      const reason = body?.error?.errors?.[0]?.reason ?? "";
      if (res.status === 403 && /quota|rateLimit/i.test(reason)) throw new YouTubeError("Cota diária da YouTube Data API esgotada. O monitoramento volta quando a cota for renovada.", "quota");
      throw new YouTubeError(`A YouTube Data API recusou a consulta (${res.status}${body?.error?.message ? `: ${body.error.message}` : ""}).`, res.status === 400 ? "invalid" : "unavailable");
    }
    return body ?? {};
  }

  /** channels.list (1 unidade). */
  async channel(ref: { id?: string; handle?: string }): Promise<YtChannel | null> {
    const r = (await this.get("channels", { part: "snippet,statistics,contentDetails", ...(ref.id ? { id: ref.id } : { forHandle: ref.handle! }) })) as { items?: RawChannel[] };
    const c = r.items?.[0];
    return c ? mapChannel(c) : null;
  }
  /** channels.list para vários ids (1 unidade por chamada de até 50). */
  async channels(ids: string[]): Promise<YtChannel[]> {
    if (!ids.length) return [];
    const r = (await this.get("channels", { part: "snippet,statistics,contentDetails", id: ids.slice(0, 50).join(","), maxResults: "50" })) as { items?: RawChannel[] };
    return (r.items ?? []).map(mapChannel);
  }
  /** playlistItems.list dos envios (1 unidade por página de 50). */
  async uploads(playlistId: string, max: number) {
    const ids: string[] = [];
    let page: string | undefined;
    let calls = 0;
    do {
      const r = (await this.get("playlistItems", { part: "contentDetails", playlistId, maxResults: "50", ...(page ? { pageToken: page } : {}) })) as { items?: { contentDetails?: { videoId?: string } }[]; nextPageToken?: string };
      calls++;
      for (const i of r.items ?? []) if (i.contentDetails?.videoId) ids.push(i.contentDetails.videoId);
      page = r.nextPageToken;
    } while (page && ids.length < max);
    return { ids: ids.slice(0, max), units: calls * YT_UNITS.playlistItems };
  }
  /** videos.list (1 unidade por chamada de até 50). */
  async videos(ids: string[]) {
    const out: YtVideo[] = [];
    let units = 0;
    for (let i = 0; i < ids.length; i += 50) {
      const r = (await this.get("videos", { part: "snippet,statistics,contentDetails", id: ids.slice(i, i + 50).join(","), maxResults: "50" })) as { items?: RawVideo[] };
      units += YT_UNITS.videos;
      for (const v of r.items ?? []) out.push({
        id: v.id, title: v.snippet?.title ?? "", description: (v.snippet?.description ?? "").slice(0, 5_000), tags: (v.snippet?.tags ?? []).slice(0, 30), publishedAt: v.snippet?.publishedAt ?? null,
        durationSec: isoDuration(v.contentDetails?.duration), thumbnailUrl: v.snippet?.thumbnails?.high?.url ?? v.snippet?.thumbnails?.medium?.url ?? v.snippet?.thumbnails?.default?.url ?? null,
        liveBroadcast: v.snippet?.liveBroadcastContent ?? null, views: num(v.statistics?.viewCount), likes: num(v.statistics?.likeCount), comments: num(v.statistics?.commentCount),
      });
    }
    return { videos: out, units };
  }
  /** search.list de canais (100 unidades — operação cara, só sob demanda). */
  async searchChannels(q: string, max = 10) {
    const r = (await this.get("search", { part: "snippet", type: "channel", q, maxResults: String(max), relevanceLanguage: "pt" })) as { items?: { id?: { channelId?: string } }[] };
    return (r.items ?? []).map((i) => i.id?.channelId).filter((x): x is string => Boolean(x));
  }
  /** search.list dos vídeos mais vistos de um canal (100 unidades). */
  async topVideoIds(channelId: string, max = 25) {
    const r = (await this.get("search", { part: "id", type: "video", channelId, order: "viewCount", maxResults: String(max) })) as { items?: { id?: { videoId?: string } }[] };
    return (r.items ?? []).map((i) => i.id?.videoId).filter((x): x is string => Boolean(x));
  }
}

type RawChannel = { id: string; snippet?: { title?: string; description?: string; customUrl?: string; country?: string; publishedAt?: string; thumbnails?: { medium?: { url?: string }; default?: { url?: string } } }; statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string; hiddenSubscriberCount?: boolean }; contentDetails?: { relatedPlaylists?: { uploads?: string } } };
type RawVideo = { id: string; snippet?: { title?: string; description?: string; tags?: string[]; publishedAt?: string; liveBroadcastContent?: string; thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } } }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string }; contentDetails?: { duration?: string } };
function mapChannel(c: RawChannel): YtChannel {
  return {
    id: c.id, title: c.snippet?.title ?? "", handle: c.snippet?.customUrl ?? null, description: c.snippet?.description ?? "", country: c.snippet?.country ?? null, publishedAt: c.snippet?.publishedAt ?? null,
    thumbnailUrl: c.snippet?.thumbnails?.medium?.url ?? c.snippet?.thumbnails?.default?.url ?? null, uploads: c.contentDetails?.relatedPlaylists?.uploads ?? null,
    subscribers: c.statistics?.hiddenSubscriberCount ? null : num(c.statistics?.subscriberCount), views: num(c.statistics?.viewCount), videoCount: num(c.statistics?.videoCount),
  };
}
