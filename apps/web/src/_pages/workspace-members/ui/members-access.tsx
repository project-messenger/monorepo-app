"use client";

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
import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Card, CardContent } from "@/shared/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Typography } from "@/shared/ui/typography";

import {
  mutationErrorMessage,
  queryErrorMessage,
} from "../model/error-messages";
import type { InviteMemberData } from "../model/invite-schema";
import { assignableRoleItemsFor } from "../model/role-items";
import { InvitationsTable } from "./invitations-table";
import { InviteMemberForm } from "./invite-member-form";
import type { AssignableRole } from "./member-role-select";
import { MembersTable } from "./members-table";
import { RolesInfoBox } from "./roles-info-box";

type MembersAccessProps = {
  workspaceId: string;
};

type LoadingCardProps = {
  children: string;
};

function LoadingCard(props: LoadingCardProps) {
  const { children } = props;

  return (
    <Card>
      <CardContent>
        <Typography as="p" className="text-muted-foreground">
          {children}
        </Typography>
      </CardContent>
    </Card>
  );
}

function MembersAccess(props: MembersAccessProps) {
  const { workspaceId } = props;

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

  if (workspaceQuery.isPending || membersQuery.isPending) {
    return <LoadingCard>Загружаем участников пространства…</LoadingCard>;
  }

  if (workspaceQuery.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Не удалось загрузить пространство</AlertTitle>
        <AlertDescription>
          {queryErrorMessage(workspaceQuery.error)}
        </AlertDescription>
      </Alert>
    );
  }

  if (membersQuery.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Не удалось загрузить участников</AlertTitle>
        <AlertDescription>
          {queryErrorMessage(membersQuery.error)}
        </AlertDescription>
      </Alert>
    );
  }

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

  // Набор доступных для приглашения ролей непустой ровно у владельца и
  // администратора (model/permissions.ts), поэтому отдельная проверка права
  // приглашать не нужна.
  const roleItems = currentUserRole
    ? assignableRoleItemsFor(currentUserRole)
    : [];
  const canManage = roleItems.length > 0;

  return (
    <div className="flex flex-col gap-6">
      {currentUserRole ? null : (
        <Alert>
          <AlertTitle>
            Управление доступно владельцу и администратору
          </AlertTitle>
          <AlertDescription>
            Не удалось определить вашу роль в пространстве, поэтому форма
            приглашения и управление ролями скрыты.
          </AlertDescription>
        </Alert>
      )}

      {canManage ? (
        <Card>
          <CardContent>
            <InviteMemberForm
              onInvite={handleInvite}
              isPending={inviteMember.isPending}
              roleItems={roleItems}
            />
          </CardContent>
        </Card>
      ) : null}

      <Tabs defaultValue="members" className="gap-4">
        <TabsList variant="filled">
          <TabsTrigger value="members">
            Участники
            <Typography as="span" className="tabular-nums">
              {members.length}
            </Typography>
          </TabsTrigger>
          <TabsTrigger value="invitations">
            Приглашения
            <Typography as="span" className="tabular-nums">
              {invitations.length}
            </Typography>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="members" className="flex flex-col gap-4">
          <MembersTable
            members={members}
            currentUserId={currentUserId}
            currentUserRole={currentUserRole}
            onChangeRole={handleRoleChange}
            onRemove={handleRemove}
            pendingUserId={
              changeRole.isPending
                ? (changeRole.variables?.userId ?? null)
                : removeMember.isPending
                  ? (removeMember.variables?.userId ?? null)
                  : null
            }
          />
          <RolesInfoBox />
        </TabsContent>

        <TabsContent value="invitations">
          {invitationsQuery.isError ? (
            <Alert variant="destructive">
              <AlertTitle>Не удалось загрузить приглашения</AlertTitle>
              <AlertDescription>
                {queryErrorMessage(invitationsQuery.error)}
              </AlertDescription>
            </Alert>
          ) : (
            <InvitationsTable
              invitations={invitations}
              canRevoke={canManage}
              canInvite={canManage}
              isLoading={invitationsQuery.isPending}
              onRevoke={handleRevoke}
              pendingInvitationId={
                cancelInvitation.isPending
                  ? (cancelInvitation.variables?.invitationId ?? null)
                  : null
              }
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export { MembersAccess };
export type { MembersAccessProps };
