"use client";

import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Card, CardContent } from "@/shared/ui/card";

import { useMembersAccess } from "../model/use-members-access";
import { InviteMemberForm } from "./invite-member-form";
import { LoadingCard } from "./loading-card";
import { Members } from "./members";
import { QueryErrorAlert } from "./query-error-alert";

type MembersAccessProps = {
  workspaceId: string;
};

function MembersAccess(props: MembersAccessProps) {
  const { workspaceId } = props;

  const {
    members,
    invitations,
    currentUserId,
    currentUserRole,
    canManage,
    roleItems,
    isWorkspaceLoading,
    isMembersLoading,
    isInvitationsLoading,
    workspaceError,
    membersError,
    invitationsError,
    isInvitePending,
    pendingUserId,
    pendingInvitationId,
    handleInvite,
    handleRoleChange,
    handleRemove,
    handleRevoke,
  } = useMembersAccess(workspaceId);

  if (isWorkspaceLoading || isMembersLoading) {
    return <LoadingCard description="Загружаем участников пространства…" />;
  }

  if (workspaceError) {
    return (
      <QueryErrorAlert
        title="Не удалось загрузить пространство"
        error={workspaceError}
      />
    );
  }

  if (membersError) {
    return (
      <QueryErrorAlert
        title="Не удалось загрузить участников"
        error={membersError}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {!currentUserRole && (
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
      {canManage && (
        <Card>
          <CardContent>
            <InviteMemberForm
              onInvite={handleInvite}
              isPending={isInvitePending}
              roleItems={roleItems}
            />
          </CardContent>
        </Card>
      )}
      <Members
        currentUserId={currentUserId}
        currentUserRole={currentUserRole}
        canManage={canManage}
        members={members}
        invitations={invitations}
        invitationsLoading={isInvitationsLoading}
        invitationsError={invitationsError}
        pendingUserId={pendingUserId}
        pendingInvitationId={pendingInvitationId}
        onChangeRole={handleRoleChange}
        onRemove={handleRemove}
        onRevoke={handleRevoke}
      />
    </div>
  );
}

export { MembersAccess };
export type { MembersAccessProps };
