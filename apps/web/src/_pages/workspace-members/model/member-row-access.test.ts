import { describe, expect, it } from "vitest";

import { getMemberRowAccess } from "./member-row-access";
import type { WorkspaceMember } from "./types";

const member: WorkspaceMember = {
  userId: "6f1c1c3e-0000-4000-8000-000000000002",
  name: "Анна Смирнова",
  email: "anna@orbital.team",
  role: "member",
  joinedAt: "2026-11-02T10:00:00.000Z",
};
const owner: WorkspaceMember = {
  ...member,
  userId: "6f1c1c3e-0000-4000-8000-000000000001",
  role: "owner",
};
const admin: WorkspaceMember = {
  ...member,
  userId: "6f1c1c3e-0000-4000-8000-000000000003",
  role: "admin",
};

describe("getMemberRowAccess", () => {
  it("не даёт прав, если роль текущего пользователя не определена", () => {
    const access = getMemberRowAccess({
      member,
      currentUserId: "6f1c1c3e-0000-4000-8000-000000000004",
    });
    expect(access.isCurrentUser).toBe(false);
    expect(access.canChangeRole).toBe(false);
    expect(access.canRemove).toBe(false);
    expect(access.hasRoleSelect).toBe(false);
    expect(access.assignableRole).toBe("member");
  });

  it("владелец может менять роль и удалять участника", () => {
    const access = getMemberRowAccess({
      member,
      currentUserId: owner.userId,
      currentUserRole: "owner",
    });
    expect(access.canChangeRole).toBe(true);
    expect(access.canRemove).toBe(true);
    expect(access.hasRoleSelect).toBe(true);
    expect(access.assignableRole).toBe("member");
  });

  it("владелец не может управлять собой", () => {
    const access = getMemberRowAccess({
      member: owner,
      currentUserId: owner.userId,
      currentUserRole: "owner",
    });
    expect(access.isCurrentUser).toBe(true);
    expect(access.canChangeRole).toBe(false);
    expect(access.canRemove).toBe(false);
  });

  it("владелец не удаляет владельца", () => {
    const access = getMemberRowAccess({
      member: owner,
      currentUserId: "6f1c1c3e-0000-4000-8000-000000000004",
      currentUserRole: "owner",
    });
    expect(access.assignableRole).toBeNull();
    expect(access.hasRoleSelect).toBe(false);
    expect(access.canRemove).toBe(false);
  });

  it("администратор удаляет участника, но не меняет роли и не удаляет администратора", () => {
    const asMember = getMemberRowAccess({
      member,
      currentUserId: admin.userId,
      currentUserRole: "admin",
    });
    expect(asMember.canChangeRole).toBe(false);
    expect(asMember.canRemove).toBe(true);
    expect(asMember.hasRoleSelect).toBe(false);

    const asAdmin = getMemberRowAccess({
      member: admin,
      currentUserId: admin.userId,
      currentUserRole: "admin",
    });
    expect(asAdmin.canRemove).toBe(false);
  });
});
