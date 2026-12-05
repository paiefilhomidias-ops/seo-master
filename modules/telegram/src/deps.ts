import type { AgentCoreService } from "@seo-master/agent-core";
import { withUser, type Database, type Tx } from "@seo-master/db";
import type { SigmaService } from "@seo-master/module-sigma";
import type { WorkspaceService, WorkspaceStorage } from "@seo-master/module-workspace";
import type { TelegramClient } from "./client";

export type Actor = { userId: string; workspaceId: string };

export type TelegramConfig = {
  /** Token do bot (BotFather). Sem ele, o módulo fica "não configurado". */
  token: string | null;
  /** URL pública HTTPS do webhook (ex.: https://api.seudominio.com/api/telegram/webhook). */
  webhookUrl: string | null;
  /** Segredo enviado pelo Telegram no cabeçalho X-Telegram-Bot-Api-Secret-Token (1–256: A-Z a-z 0-9 _ -). */
  webhookSecret: string | null;
  /** webhook (produção) ou polling (desenvolvimento sem URL pública). */
  mode: "webhook" | "polling" | "off";
  /** Endereço público do SEO Master para os botões "Abrir no SEO Master" (sem ele, os botões de link não aparecem). */
  appUrl: string | null;
};

/** Integrações opcionais com outros módulos (injetadas pelo app; nada é simulado). */
export type TelegramIntegrations = {
  /** SpySEO: relatório estratégico real (consome créditos de IA). */
  spyReport?: (a: Actor, request: string) => Promise<{ title: string; summary: string; markdown: string }>;
  /** SpySEO: canais coletados (para a confirmação). */
  spyChannels?: (a: Actor) => Promise<{ name: string }[]>;
  /** Channel Architect: manuais aprovados dos canais. */
  channelManuals?: (a: Actor) => Promise<{ id: string; name: string }[]>;
  channelManual?: (a: Actor, channelId: string) => Promise<{ name: string; markdown: string }>;
  /** Contexto real dos agentes de módulo (SpySEO, Channel Architect, Voiceover Architect) para o chat. */
  moduleContext?: Partial<Record<"spyseo-analyst" | "channel-architect" | "voiceover-architect", (a: Actor) => Promise<string>>>;
};

export type TelegramDeps = {
  db: Database;
  workspace: WorkspaceService;
  sigma: SigmaService;
  core: AgentCoreService;
  storage: WorkspaceStorage;
  client: TelegramClient | null;
  config: TelegramConfig;
  integrations?: TelegramIntegrations;
  /** Admin Panel: conta suspensa não usa o bot. */
  isSuspended?: (userId: string) => boolean;
  log?: { error: (obj: unknown, msg?: string) => void; info?: (obj: unknown, msg?: string) => void; warn?: (obj: unknown, msg?: string) => void };
};

export class TelegramError extends Error {
  constructor(
    readonly code: "not_found" | "validation_error" | "conflict" | "forbidden" | "not_configured" | "rate_limited",
    message: string,
  ) {
    super(message);
  }
}

export const tx = <T>(d: TelegramDeps, actor: Actor, fn: (tx: Tx) => Promise<T>) => withUser(d.db, actor.userId, fn);
export const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/** Ação bloqueada pelas permissões do vínculo ou fora do escopo (mensagem mostrada ao usuário). */
export class Denied extends Error {}
