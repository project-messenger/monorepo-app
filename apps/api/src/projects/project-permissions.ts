import type { WorkspaceRole } from '../workspaces/workspaces.schema.js';
import type { ProjectRole } from './projects.schema.js';

// Who may do what with a project: the "Управление проектами" rows of the
// workspace matrix and the "Управление проектом" rows of the project matrix in
// docs/permissions.md, plus "Проекты: создание, видимость, удаление". Plain
// functions with no database, like workspace-permissions.ts.
//
// `workspaceRole` is the caller's role in the project's workspace,
// `projectRole` their role in the project, `null` when they are not in it.

/** Workspace Owner and Admin: they create projects and see all of them. */
function isWorkspaceManager(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin';
}

/** "Создание проектов": workspace Owner and Admin. */
export function canCreateProject(workspaceRole: WorkspaceRole): boolean {
  return isWorkspaceManager(workspaceRole);
}

/**
 * Whether the project exists for the caller at all: a project member, or a
 * workspace Owner or Admin before joining. For anyone else the API answers
 * 404, as for a missing project.
 */
export function canSeeProject(
  workspaceRole: WorkspaceRole,
  projectRole: ProjectRole | null,
): boolean {
  return projectRole !== null || isWorkspaceManager(workspaceRole);
}

/** Members and, later, content: only after joining. */
export function canSeeProjectMembers(projectRole: ProjectRole | null): boolean {
  return projectRole !== null;
}

/** "Изменение названия и описания проекта": Project Admin. */
export function canEditProject(projectRole: ProjectRole | null): boolean {
  return projectRole === 'project_admin';
}

/**
 * Only the workspace Owner and Admin, also when they are not in the project.
 * A Project Admin who is a workspace Member cannot.
 */
export function canDeleteProject(workspaceRole: WorkspaceRole): boolean {
  return isWorkspaceManager(workspaceRole);
}

/**
 * "Добавление участников проекта": a Project Admin adds anyone; a workspace
 * Owner or Admin adds themselves ("Добавление себя в любой проект").
 */
export function canAddProjectMember(
  workspaceRole: WorkspaceRole,
  projectRole: ProjectRole | null,
  self: boolean,
): boolean {
  return (
    projectRole === 'project_admin' ||
    (self && isWorkspaceManager(workspaceRole))
  );
}

/**
 * "Назначение и изменение ролей": a Project Admin changes anyone's role; a
 * workspace Owner or Admin who is in the project changes their own role to any
 * ("смена своей роли в нём на любую").
 */
export function canChangeProjectRole(
  workspaceRole: WorkspaceRole,
  projectRole: ProjectRole | null,
  self: boolean,
): boolean {
  return (
    projectRole === 'project_admin' ||
    (self && projectRole !== null && isWorkspaceManager(workspaceRole))
  );
}

/**
 * "Удаление участников проекта": only a Project Admin, any member, themselves
 * included. Leaving on one's own is an open question (docs/permissions.md).
 */
export function canRemoveProjectMember(
  projectRole: ProjectRole | null,
): boolean {
  return projectRole === 'project_admin';
}

/** "Создание открытых и закрытых каналов": only a Project Admin (KAN-106). */
export function canCreateChannel(projectRole: ProjectRole | null): boolean {
  return projectRole === 'project_admin';
}

/** "Удаление задач": only a Project Admin (KAN-122). */
export function canDeleteTask(projectRole: ProjectRole | null): boolean {
  return projectRole === 'project_admin';
}

/** "Архивирование и восстановление задач": only a Project Admin (KAN-122). */
export function canArchiveTask(projectRole: ProjectRole | null): boolean {
  return projectRole === 'project_admin';
}

/** "Настройка колонок канбан-доски": only a Project Admin (KAN-121). */
export function canManageBoardColumns(
  projectRole: ProjectRole | null,
): boolean {
  return projectRole === 'project_admin';
}

/**
 * "Управление участниками закрытых каналов" and "Самостоятельное вступление
 * в закрытый канал": only a Project Admin (KAN-106).
 */
export function canManageClosedChannel(
  projectRole: ProjectRole | null,
): boolean {
  return projectRole === 'project_admin';
}
