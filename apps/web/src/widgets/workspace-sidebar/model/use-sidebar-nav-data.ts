import {
  useConversationsControllerFindDirectMessages,
  useProjectsControllerFindAll,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import type {
  SidebarNavItem,
  SidebarNavSection,
  SidebarProjectItem,
  SidebarSectionAction,
} from "../config/nav-sections";

export type SidebarNavSectionStatus = "loading" | "error" | "ready";

export type SidebarNavSectionData<
  Item extends SidebarNavItem = SidebarNavItem,
> = {
  section: SidebarNavSection<Item>;
  status: SidebarNavSectionStatus;
};

const PROJECTS_LABEL = "Проекты";
const DIRECT_MESSAGES_LABEL = "Личные сообщения";
const CREATE_PROJECT_ACTION: SidebarSectionAction = {
  id: "create-project",
  label: "Создать проект",
};

function toSectionStatus(query: {
  isPending: boolean;
  isError: boolean;
}): SidebarNavSectionStatus {
  if (query.isPending) {
    return "loading";
  }
  if (query.isError) {
    return "error";
  }
  return "ready";
}

/** Секции сайдбара пространства: проекты и личные сообщения из API. */
export function useSidebarNavData(workspaceId: string): {
  projects: SidebarNavSectionData<SidebarProjectItem>;
  directMessages: SidebarNavSectionData | null;
} {
  const projectsQuery = useProjectsControllerFindAll(workspaceId);
  const projects: SidebarNavSectionData<SidebarProjectItem> = {
    section: {
      id: "projects",
      label: PROJECTS_LABEL,
      action: CREATE_PROJECT_ACTION,
      items:
        projectsQuery.data?.map((project) => ({
          id: project.id,
          label: project.name,
          href: ROUTES.workspaceProject(workspaceId, project.id),
          role: project.role,
        })) ?? [],
    },
    status: toSectionStatus(projectsQuery),
  };

  const directMessagesQuery =
    useConversationsControllerFindDirectMessages(workspaceId);
  const directMessagesStatus = toSectionStatus(directMessagesQuery);
  const directMessagesItems =
    directMessagesQuery.data?.map((dm) => ({
      id: dm.id,
      label: dm.otherUser.name,
      href: ROUTES.workspaceDirectMessage(workspaceId, dm.id),
    })) ?? [];

  // При успешном ответе без личных сообщений секция не нужна (null),
  // а во время загрузки или при ошибке показываем её с пустым списком.
  const directMessages: SidebarNavSectionData | null =
    directMessagesStatus === "ready" && directMessagesItems.length === 0
      ? null
      : {
          section: {
            id: "direct-messages",
            label: DIRECT_MESSAGES_LABEL,
            items: directMessagesItems,
          },
          status: directMessagesStatus,
        };

  return { projects, directMessages };
}
