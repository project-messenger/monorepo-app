import { useProjectsControllerFindAll } from "@/shared/api";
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

/** Загружает проекты текущего пространства из API. */
export function useSidebarNavData(workspaceId: string): {
  projects: SidebarNavSectionData<SidebarProjectItem>;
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

  return { projects };
}
