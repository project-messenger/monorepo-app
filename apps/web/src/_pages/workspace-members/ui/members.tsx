import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";

import type {
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspaceRole,
} from "../model/types";
import { InvitationsTable } from "./invitations-table";
import type { AssignableRole } from "./member-role-select";
import { MembersTable } from "./members-table";
import { QueryErrorAlert } from "./query-error-alert";
import { RolesInfoBox } from "./roles-info-box";
import { TabCount } from "./tab-count";

type MembersProps = {
  currentUserId: string;
  /** Роль из данных пространства; undefined — определить не удалось. */
  currentUserRole?: WorkspaceRole;
  canManage: boolean;
  members: WorkspaceMember[];
  invitations: WorkspaceInvitation[];
  invitationsLoading: boolean;
  /** Загрузка списка участников: таб показывает своё состояние. */
  membersLoading: boolean;
  /** Ошибка загрузки участников: null — ошибки нет. */
  membersError: unknown;
  /** Ошибка загрузки приглашений: null — ошибки нет. */
  invitationsError: unknown;
  pendingUserId: string | null;
  pendingInvitationId: string | null;
  onChangeRole: (member: WorkspaceMember, role: AssignableRole) => void;
  onRemove: (member: WorkspaceMember) => void;
  onRevoke: (invitation: WorkspaceInvitation) => void;
};

/** Блок «Участники / Приглашения»: табы, списки и счётчики. */
function Members(props: MembersProps) {
  const {
    currentUserId,
    currentUserRole,
    canManage,
    members,
    invitations,
    invitationsLoading,
    membersLoading,
    membersError,
    invitationsError,
    pendingUserId,
    pendingInvitationId,
    onChangeRole,
    onRemove,
    onRevoke,
  } = props;

  return (
    <Tabs defaultValue="members" className="gap-4">
      <TabsList variant="filled">
        <TabsTrigger value="members">
          Участники
          <TabCount count={members.length} error={membersError} />
        </TabsTrigger>
        <TabsTrigger value="invitations">
          Приглашения
          <TabCount count={invitations.length} error={invitationsError} />
        </TabsTrigger>
      </TabsList>
      <TabsContent value="members" className="flex flex-col gap-4">
        {membersError ? (
          <QueryErrorAlert
            title="Не удалось загрузить участников"
            error={membersError}
          />
        ) : (
          <>
            <MembersTable
              members={members}
              isLoading={membersLoading}
              currentUserId={currentUserId}
              currentUserRole={currentUserRole}
              onChangeRole={onChangeRole}
              onRemove={onRemove}
              pendingUserId={pendingUserId}
            />
            <RolesInfoBox />
          </>
        )}
      </TabsContent>
      <TabsContent value="invitations">
        {invitationsError ? (
          <QueryErrorAlert
            title="Не удалось загрузить приглашения"
            error={invitationsError}
          />
        ) : (
          <InvitationsTable
            invitations={invitations}
            canRevoke={canManage}
            canInvite={canManage}
            isLoading={invitationsLoading}
            onRevoke={onRevoke}
            pendingInvitationId={pendingInvitationId}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}

export { Members };
export type { MembersProps };
