import type { ProjectRole, WorkspaceRole } from "@/shared/api";

// Роли проекта для страницы создания проекта: подписи, список выбора и
// проверка права создавать проект (docs/permissions.md). Без React и хуков.

/** Подписи ролей проекта — строки «Роли проекта» из docs/permissions.md. */
const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = {
  project_admin: "Администратор проекта",
  developer: "Разработчик",
};

/** Вариант роли проекта для выбора: значение и подпись. */
type ProjectRoleItem = { value: ProjectRole; label: string };

/** Роли проекта для выбора; developer первый — безопасное значение по умолчанию. */
const PROJECT_ROLE_ITEMS: ProjectRoleItem[] = [
  { value: "developer", label: PROJECT_ROLE_LABELS.developer },
  { value: "project_admin", label: PROJECT_ROLE_LABELS.project_admin },
];

/** Роль проекта по умолчанию при создании. */
const DEFAULT_PROJECT_ROLE: ProjectRole = "developer";

// Сравниваем со списком ролей, а не приводим тип: Base UI может отдать null или строку вне списка.
function isProjectRole(value: string | null): value is ProjectRole {
  return PROJECT_ROLE_ITEMS.some((item) => item.value === value);
}

/** Создать проект вправе Owner и Admin; Member — нет («Создание проектов», docs/permissions.md). */
function canCreateProject(role: WorkspaceRole | undefined): boolean {
  return role === "owner" || role === "admin";
}

export {
  PROJECT_ROLE_LABELS,
  PROJECT_ROLE_ITEMS,
  DEFAULT_PROJECT_ROLE,
  isProjectRole,
  canCreateProject,
};
export type { ProjectRoleItem };
