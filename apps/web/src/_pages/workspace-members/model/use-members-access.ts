import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  type UpdateMemberRoleRequest,
  type WorkspaceInvitation,
  type WorkspaceMember,
  getMembersControllerFindAllQueryKey,
  getWorkspaceInvitationsControllerFindAllQueryKey,
  useMembersControllerFindAll,
  useMembersControllerRemoveMember,
  useMembersControllerUpdateRole,
  useSession,
  useWorkspaceInvitationsControllerCancel,
  useWorkspaceInvitationsControllerCreate,
  useWorkspaceInvitationsControllerFindAll,
  useWorkspacesControllerFindOne,
} from "@/shared/api";

import { mutationErrorMessage } from "./error-messages";
import type { InviteMemberData } from "./invite-schema";
import { canManageInvitations } from "./permissions";
import { assignableRoleItemsFor, type AssignableRole } from "./role-items";
import type { WorkspaceRole } from "./types";

type RoleItem = { value: AssignableRole; label: string };

/** Данные и действия страницы «Команда и доступ» для одного пространства. */
type UseMembersAccessResult = {
  members: WorkspaceMember[];
  invitations: WorkspaceInvitation[];
  currentUserId: string;
  /** Роль из данных пространства; undefined — определить не удалось. */
  currentUserRole: WorkspaceRole | undefined;
  canManage: boolean;
  roleItems: RoleItem[];
  isWorkspaceLoading: boolean;
  isMembersLoading: boolean;
  isInvitationsLoading: boolean;
  workspaceError: unknown;
  membersError: unknown;
  invitationsError: unknown;
  isInvitePending: boolean;
  pendingUserId: string | null;
  pendingInvitationId: string | null;
  handleInvite: (data: InviteMemberData) => Promise<boolean>;
  handleRoleChange: (member: WorkspaceMember, role: AssignableRole) => void;
  handleRemove: (member: WorkspaceMember) => void;
  handleRevoke: (invitation: WorkspaceInvitation) => void;
};

/**
 * Хук страницы участников пространства: запрашивает пространство, список
 * участников и приглашений, содержит мутации приглашения, смены роли,
 * удаления участника и отзыва приглашения с toast-уведомлениями и refetch.
 */
function useMembersAccess(workspaceId: string): UseMembersAccessResult {
  const queryClient = useQueryClient();
  const session = useSession();
  const workspaceQuery = useWorkspacesControllerFindOne(workspaceId);
  const membersQuery = useMembersControllerFindAll(workspaceId);
  const invitationsQuery =
    useWorkspaceInvitationsControllerFindAll(workspaceId);

  const members = membersQuery.data ?? [];
  const invitations = invitationsQuery.data ?? [];

  const currentUserId = session.data?.id ?? "";
  // Роль смотрит на данные пространства: список участников не источник прав
  // и может быть неполным.
  const currentUserRole = workspaceQuery.data?.role;

  const refetchMembers = () =>
    queryClient.invalidateQueries({
      queryKey: getMembersControllerFindAllQueryKey(workspaceId),
    });

  const refetchInvitations = () =>
    queryClient.invalidateQueries({
      queryKey: getWorkspaceInvitationsControllerFindAllQueryKey(workspaceId),
    });

  const inviteMember = useWorkspaceInvitationsControllerCreate({
    mutation: {
      onSuccess: () => {
        toast.success("Приглашение отправлено");
        void refetchInvitations();
      },
      onError: (error) => toast.error(mutationErrorMessage(error)),
    },
  });

  const changeRole = useMembersControllerUpdateRole({
    mutation: {
      onSuccess: () => {
        toast.success("Роль изменена");
        void refetchMembers();
      },
      onError: (error) => toast.error(mutationErrorMessage(error)),
    },
  });

  const removeMember = useMembersControllerRemoveMember({
    mutation: {
      onSuccess: () => {
        toast.success("Участник удалён из пространства");
        void refetchMembers();
      },
      onError: (error) => toast.error(mutationErrorMessage(error)),
    },
  });

  const cancelInvitation = useWorkspaceInvitationsControllerCancel({
    mutation: {
      onSuccess: () => {
        toast.success("Приглашение отозвано");
        void refetchInvitations();
      },
      onError: (error) => toast.error(mutationErrorMessage(error)),
    },
  });

  const handleInvite = async (data: InviteMemberData) => {
    try {
      await inviteMember.mutateAsync({ id: workspaceId, data });
      return true;
    } catch {
      // Текст ошибки уже показан в toast из onError.
      return false;
    }
  };

  const handleRoleChange = (member: WorkspaceMember, role: AssignableRole) => {
    const data: UpdateMemberRoleRequest = { role };
    changeRole.mutate({ id: workspaceId, userId: member.userId, data });
  };

  const handleRemove = (member: WorkspaceMember) => {
    removeMember.mutate({ id: workspaceId, userId: member.userId });
  };

  const handleRevoke = (invitation: WorkspaceInvitation) => {
    cancelInvitation.mutate({ id: workspaceId, invitationId: invitation.id });
  };

  const roleItems = currentUserRole
    ? assignableRoleItemsFor(currentUserRole)
    : [];
  const canManage = currentUserRole
    ? canManageInvitations(currentUserRole)
    : false;

  let pendingUserId: string | null = null;
  if (changeRole.isPending) {
    pendingUserId = changeRole.variables?.userId ?? null;
  } else if (removeMember.isPending) {
    pendingUserId = removeMember.variables?.userId ?? null;
  }
  const pendingInvitationId = cancelInvitation.isPending
    ? (cancelInvitation.variables?.invitationId ?? null)
    : null;

  return {
    members,
    invitations,
    currentUserId,
    currentUserRole,
    canManage,
    roleItems,
    isWorkspaceLoading: workspaceQuery.isPending,
    isMembersLoading: membersQuery.isPending,
    isInvitationsLoading: invitationsQuery.isPending,
    workspaceError: workspaceQuery.error,
    membersError: membersQuery.error,
    invitationsError: invitationsQuery.error,
    isInvitePending: inviteMember.isPending,
    pendingUserId,
    pendingInvitationId,
    handleInvite,
    handleRoleChange,
    handleRemove,
    handleRevoke,
  };
}

export { useMembersAccess };
export type { UseMembersAccessResult, RoleItem };
