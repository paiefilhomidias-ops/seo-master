import type { ChannelSnapshot } from "@seo-master/contracts";
import { ChannelError } from "./errors";

/**
 * Cliente da YouTube Data API v3 (API oficial) para dados PÚBLICOS de canais.
 * Exige chave de API no servidor (YOUTUBE_API_KEY). Dados privados (Analytics)
 * exigem OAuth do dono do canal — ainda não implementado.
 */
export class YouTubeDataClient {
  constructor(private readonly opts: { apiKey?: string; fetch?: typeof fetch; baseUrl?: string } = {}) {}

  get configured() {
    return Boolean(this.opts.apiKey);
  }

  private async get(path: string, params: Record<string, string>) {
    const url = new URL(`${this.opts.baseUrl ?? "https://www.googleapis.com/youtube/v3"}/${path}`);
    for (const [k, v] of Object.entries({ ...params, key: this.opts.apiKey! })) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await (this.opts.fetch ?? fetch)(url, { signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new ChannelError("integration_unavailable", "Não foi possível acessar a YouTube Data API agora. Tente de novo ou informe os dados manualmente.");
    }
    const body = (await res.json().catch(() => null)) as { error?: { message?: string }; items?: unknown[] } | null;
    if (!res.ok) throw new ChannelError("integration_unavailable", `A YouTube Data API recusou a consulta (${res.status}${body?.error?.message ? `: ${body.error.message}` : ""}).`);
    return body ?? {};
  }

  /** Aceita @handle, ID do canal (UC…) ou endereço do canal. */
  static parseRef(input: string): { handle?: string; id?: string } | null {
    const v = input.trim();
    const url = v.match(/youtube\.com\/(?:(@[\w.-]+)|channel\/(UC[\w-]{22}))/i);
    if (url) return url[1] ? { handle: url[1] } : { id: url[2] };
    if (/^UC[\w-]{22}$/.test(v)) return { id: v };
    if (/^@?[\w.-]{3,100}$/.test(v)) return { handle: v.startsWith("@") ? v : `@${v}` };
    return null;
  }

  async channelSnapshot(ref: string, notes = ""): Promise<ChannelSnapshot> {
    if (!this.configured) throw new ChannelError("integration_unavailable", "A YouTube Data API não está configurada neste ambiente (YOUTUBE_API_KEY ausente). Informe os dados do canal manualmente.");
    const r = YouTubeDataClient.parseRef(ref);
    if (!r) throw new ChannelError("validation_error", "Informe o @ do canal, o ID (UC…) ou o endereço do canal.");
    const res = (await this.get("channels", { part: "snippet,statistics,brandingSettings,contentDetails", ...(r.id ? { id: r.id } : { forHandle: r.handle! }) })) as { items?: YtChannel[] };
    const ch = res.items?.[0];
    if (!ch) throw new ChannelError("not_found", "Canal não encontrado na YouTube Data API.");
    let recent: ChannelSnapshot["recentVideos"] = [];
    const uploads = ch.contentDetails?.relatedPlaylists?.uploads;
    if (uploads) {
      const pl = (await this.get("playlistItems", { part: "contentDetails", playlistId: uploads, maxResults: "15" })) as { items?: { contentDetails?: { videoId?: string } }[] };
      const ids = (pl.items ?? []).map((i) => i.contentDetails?.videoId).filter((x): x is string => Boolean(x));
      if (ids.length) {
        const vs = (await this.get("videos", { part: "snippet,statistics", id: ids.join(",") })) as { items?: YtVideo[] };
        recent = (vs.items ?? []).map((v) => ({ title: v.snippet?.title ?? "", publishedAt: v.snippet?.publishedAt ?? null, views: num(v.statistics?.viewCount) }));
      }
    }
    const hidden = ch.statistics?.hiddenSubscriberCount;
    return {
      source: "youtube_data_api",
      fetchedAt: new Date().toISOString(),
      title: ch.snippet?.title ?? "",
      handle: ch.snippet?.customUrl ?? r.handle ?? null,
      description: ch.snippet?.description ?? "",
      country: ch.snippet?.country ?? null,
      publishedAt: ch.snippet?.publishedAt ?? null,
      keywords: ch.brandingSettings?.channel?.keywords ?? null,
      stats: { subscribers: hidden ? null : num(ch.statistics?.subscriberCount), views: num(ch.statistics?.viewCount), videos: num(ch.statistics?.videoCount) },
      recentVideos: recent,
      notes,
    };
  }
}

const num = (v: string | undefined) => (v === undefined || v === null || Number.isNaN(Number(v)) ? null : Number(v));
type YtChannel = {
  snippet?: { title?: string; description?: string; customUrl?: string; country?: string; publishedAt?: string };
  statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string; hiddenSubscriberCount?: boolean };
  brandingSettings?: { channel?: { keywords?: string } };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
};
type YtVideo = { snippet?: { title?: string; publishedAt?: string }; statistics?: { viewCount?: string } };
