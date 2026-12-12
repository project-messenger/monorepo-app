"use client";

import { useMemo } from "react";

import {
  type WorkspaceMember,
  type WorkspaceRole,
  useMembersControllerFindAll,
  useSession,
  useWorkspacesControllerFindOne,
} from "@/shared/api";

import { canCreateProject } from "./project-roles";
import { selectableMembers } from "./use-project-members";

// Данные и права страницы «Создание проекта»: пространство, список
// участников и решение о том, может ли текущий пользователь создавать проект.

/** Данные гейта доступа страницы создания проекта для одного пространства. */
type UseCreateProjectAccessResult = {
  currentUserId: string | undefined;
  /** Роль из данных пространства; undefined — определить не удалось. */
  currentUserRole: WorkspaceRole | undefined;
  canCreate: boolean;
  members: WorkspaceMember[];
  isWorkspaceLoading: boolean;
  isSessionLoading: boolean;
  isMembersLoading: boolean;
  workspaceError: unknown;
  membersError: unknown;
  sessionError: unknown;
  /** Повторный запрос сессии: нужен, пока пользователь не получен. */
  refetchSession: () => void;
  /** Повторный запрос списка участников после ошибки. */
  refetchMembers: () => void;
};

/**
 * Хук страницы создания проекта: запрашивает пространство и его участников,
 * определяет роль текущего пользователя и право создавать проект
 * (docs/permissions.md), а список участников отдаёт без создателя —
 * он не выбирает сам себя.
 */
function useCreateProjectAccess(
  workspaceId: string,
): UseCreateProjectAccessResult {
  const session = useSession();
  const workspaceQuery = useWorkspacesControllerFindOne(workspaceId);
  const membersQuery = useMembersControllerFindAll(workspaceId);

  // Без сессии неизвестно, кто создатель: список участников не показываем.
  const currentUserId = session.data?.id;
  // Роль смотрит на данные пространства: список участников не источник прав
  // и может быть неполным.
  const currentUserRole = workspaceQuery.data?.role;
  const members = useMemo(
    () => selectableMembers(membersQuery.data ?? [], currentUserId),
    [membersQuery.data, currentUserId],
  );
  const canCreate = canCreateProject(currentUserRole);

  return {
    currentUserId,
    currentUserRole,
    canCreate,
    members,
    isWorkspaceLoading: workspaceQuery.isPending,
    isSessionLoading: session.isPending,
    isMembersLoading: membersQuery.isPending,
    // Ошибка фонового обновления при уже загруженных данных не блокирует форму.
    workspaceError:
      workspaceQuery.data === undefined ? workspaceQuery.error : null,
    membersError: membersQuery.error,
    // Ошибка фонового обновления сессии при уже известном пользователе не блокирует форму.
    sessionError: session.data === undefined ? session.error : null,
    refetchSession: () => {
      void session.refetch();
    },
    refetchMembers: () => {
      void membersQuery.refetch();
    },
  };
}

export { useCreateProjectAccess };
export type { UseCreateProjectAccessResult };
