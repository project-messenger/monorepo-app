"use client";

import { useState } from "react";

import { Card, CardContent } from "@/shared/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";

import {
  MOCK_CURRENT_USER_ID,
  MOCK_INVITATIONS,
  MOCK_MEMBERS,
} from "../model/mock-data";
import type { InviteMemberData } from "../model/invite-schema";
import type { WorkspaceInvitation, WorkspaceMember } from "../model/types";
import { InvitationsTable } from "./invitations-table";
import { InviteMemberForm } from "./invite-member-form";
import type { AssignableRole } from "./member-role-select";
import { MembersTable } from "./members-table";
import { RolesInfoBox } from "./roles-info-box";

// Данных бэкенда пока нет: состояние живёт в виджете и сбрасывается при перезагрузке.
function MembersAccess() {
  const [members, setMembers] = useState<WorkspaceMember[]>(MOCK_MEMBERS);
  const [invitations, setInvitations] =
    useState<WorkspaceInvitation[]>(MOCK_INVITATIONS);

  const handleInvite = ({ email, role }: InviteMemberData) => {
    const invitation: WorkspaceInvitation = {
      id: `invitation-${crypto.randomUUID()}`,
      email,
      role,
      status: "pending",
      invitedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };

    setInvitations((current) => [...current, invitation]);
  };

  const handleRoleChange = (memberId: string, role: AssignableRole) => {
    setMembers((current) =>
      current.map((member) =>
        member.id === memberId ? { ...member, role } : member,
      ),
    );
  };

  const handleRemove = (memberId: string) => {
    setMembers((current) => current.filter((member) => member.id !== memberId));
  };

  const handleRevoke = (invitationId: string) => {
    setInvitations((current) =>
      current.filter((invitation) => invitation.id !== invitationId),
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent>
          <InviteMemberForm onInvite={handleInvite} />
        </CardContent>
      </Card>

      <Tabs defaultValue="members" className="gap-4">
        <TabsList variant="line">
          <TabsTrigger value="members">
            Участники
            <span className="text-muted-foreground tabular-nums">
              {members.length}
            </span>
          </TabsTrigger>
          <TabsTrigger value="invitations">
            Приглашения
            <span className="text-muted-foreground tabular-nums">
              {invitations.length}
            </span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="members" className="flex flex-col gap-4">
          <MembersTable
            members={members}
            currentUserId={MOCK_CURRENT_USER_ID}
            onRoleChange={handleRoleChange}
            onRemove={handleRemove}
          />
          <RolesInfoBox />
        </TabsContent>

        <TabsContent value="invitations">
          <InvitationsTable invitations={invitations} onRevoke={handleRevoke} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

export { MembersAccess };
