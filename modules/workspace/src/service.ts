import type { WorkspaceHomeDTO } from "@seo-master/contracts";
import { ConversationService } from "./conversations";
import type { Actor, WorkspaceDeps } from "./deps";
import { ProjectFileService } from "./files";
import { NotificationService } from "./notifications";
import { ProjectService } from "./projects";
import { SearchService } from "./search";
import { WorkTaskService } from "./tasks";

/** Projects & AI Workspace: fachada dos serviços do módulo. */
export class WorkspaceService {
  readonly projects: ProjectService;
  readonly conversations: ConversationService;
  readonly files: ProjectFileService;
  readonly tasks: WorkTaskService;
  readonly notifications: NotificationService;
  readonly search: SearchService;

  constructor(readonly deps: WorkspaceDeps) {
    this.projects = new ProjectService(deps);
    this.conversations = new ConversationService(deps);
    this.files = new ProjectFileService(deps);
    this.tasks = new WorkTaskService(deps);
    this.notifications = new NotificationService(deps, this.tasks);
    this.search = new SearchService(deps, this.projects, this.conversations);
    deps.core.onTaskEvent((e) => void this.notifications.onCoreTask(e));
  }

  /** Painel: projetos recentes, chats em andamento, próximos prazos e notificações não lidas. */
  async home(actor: Actor): Promise<WorkspaceHomeDTO> {
    const from = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    const [recentProjects, activeConversations, upcoming, unread] = await Promise.all([
      this.projects.list(actor, { sort: "recent", limit: 6 }),
      this.conversations.list(actor, { limit: 8 }),
      this.tasks.calendar(actor, { from: new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10), to }),
      this.notifications.unreadCount(actor),
    ]);
    return { recentProjects, activeConversations, upcoming: upcoming.filter((i) => !i.done && (i.date >= from || i.kind === "task")).slice(0, 12), unreadNotifications: unread };
  }

  async idle() {
    await this.conversations.idle();
  }
}
