import { eq } from "drizzle-orm";
import { SIGMA_HANDOFF_EVENT, SigmaHandoffV1 } from "@seo-master/contracts";
import { asSystem, projectContexts, projects } from "@seo-master/db";
import type { SigmaService } from "./service";

type Subscribable = { on: (type: string, handler: (e: { payload: unknown; workspaceId: string }) => Promise<void>) => unknown };

/** Liga o Sigma aos eventos da plataforma (ex.: briefing enviado pelo Idea Studio). */
export function registerSigmaSubscribers(bus: Subscribable, service: SigmaService) {
  bus.on(SIGMA_HANDOFF_EVENT, async (event) => {
    const { projectId, contextId } = event.payload as { projectId: string; contextId: string };
    // Leitura de sistema apenas para descobrir em nome de quem agir; o processamento roda com RLS do dono.
    const row = await asSystem(service.core.deps.db, async (tx) => {
      const [p] = await tx.select().from(projects).where(eq(projects.id, projectId));
      const [c] = await tx.select().from(projectContexts).where(eq(projectContexts.id, contextId));
      return p && c && p.workspaceId === event.workspaceId && c.projectId === p.id ? { p, c } : null;
    });
    if (!row) return;
    const actor = { userId: row.p.createdBy, workspaceId: row.p.workspaceId };
    await service.intake(actor, projectId, SigmaHandoffV1.parse(row.c.payload));
  });
}
