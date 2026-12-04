import { eq, sql } from "drizzle-orm";
import { asSystem, telegramSessions } from "@seo-master/db";
import type { TelegramDeps } from "./deps";
import type { LinkRow } from "./links";

/** Ação de um botão (guardada no servidor; o botão leva só uma chave curta). */
export type Ref = { a: string } & Record<string, unknown>;

export type TaskDraft = {
  title?: string;
  projectId?: string | null;
  projectName?: string | null;
  dueDate?: string | null;
  reminderMinutes?: number | null;
  priority?: "high" | "medium" | "low";
  agentSlug?: string | null;
  agentName?: string | null;
};

/** Fluxo guiado em andamento (a próxima mensagem de texto responde a ele). */
export type Flow =
  | { kind: "newtask"; step: "title" | "project" | "due" | "due_text" | "reminder" | "priority" | "agent" | "confirm"; data: TaskDraft }
  | { kind: "newproject"; step: "name" | "description" | "confirm"; data: { name?: string; description?: string } }
  | { kind: "comment"; taskId: string }
  | { kind: "changes"; coreTaskId: string }
  | { kind: "sigma_new" }
  | { kind: "attach"; fileIds: string[]; names: string[] }
  | { kind: "spy_report" };

export type SessionState = {
  /** Agente da conversa atual (padrão: Sigma). */
  agent: string;
  /** Projeto usado como contexto. */
  projectId: string | null;
  projectName: string | null;
  /** Conversa exclusiva por agente e projeto ("agente|projeto" → id da conversa). */
  convs: Record<string, string>;
  flow: Flow | null;
  refs: Record<string, Ref>;
  order: string[];
  seq: number;
};

const MAX_REFS = 200;

export const emptySession = (): SessionState => ({ agent: "sigma", projectId: null, projectName: null, convs: {}, flow: null, refs: {}, order: [], seq: 0 });

export async function loadSession(d: TelegramDeps, link: LinkRow): Promise<SessionState> {
  const [r] = await asSystem(d.db, (t) => t.select().from(telegramSessions).where(eq(telegramSessions.linkId, link.id)));
  return { ...emptySession(), ...((r?.state ?? {}) as Partial<SessionState>) };
}

export async function saveSession(d: TelegramDeps, link: LinkRow, s: SessionState) {
  await asSystem(d.db, (t) =>
    t
      .insert(telegramSessions)
      .values({ linkId: link.id, workspaceId: link.workspaceId, userId: link.userId, state: s })
      .onConflictDoUpdate({ target: telegramSessions.linkId, set: { state: s, updatedAt: sql`now()` } }),
  );
}

/** Registra a ação de um botão e devolve o callback_data (até 64 bytes). */
export function ref(s: SessionState, r: Ref) {
  const tok = (s.seq++).toString(36);
  s.refs[tok] = r;
  s.order.push(tok);
  while (s.order.length > MAX_REFS) delete s.refs[s.order.shift()!];
  return `x:${tok}`;
}
