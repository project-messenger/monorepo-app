import { describe, expect, it } from "vitest";

import {
  canChangeMemberRole,
  canInviteWithRole,
  canManageInvitations,
  canRemoveMember,
} from "./permissions";
import type { AssignableWorkspaceRole, WorkspaceRole } from "./types";

describe("canManageInvitations", () => {
  it.each([
    ["owner", true],
    ["admin", true],
    ["member", false],
  ] as const)("роль %s — управление приглашениями: %s", (role, expected) => {
    expect(canManageInvitations(role)).toBe(expected);
  });
});

describe("canInviteWithRole", () => {
  it.each([
    ["owner", "admin", true],
    ["owner", "member", true],
    ["admin", "member", true],
    ["admin", "admin", false],
    ["member", "member", false],
  ] as const)(
    "%s приглашает %s — %s",
    (role: WorkspaceRole, invited: AssignableWorkspaceRole, expected) => {
      expect(canInviteWithRole(role, invited)).toBe(expected);
    },
  );
});

describe("canChangeMemberRole", () => {
  it.each([
    ["owner", true],
    ["admin", false],
    ["member", false],
  ] as const)("роль %s — смена роли участника: %s", (role, expected) => {
    expect(canChangeMemberRole(role)).toBe(expected);
  });
});

describe("canRemoveMember", () => {
  it.each([
    ["owner", "admin", true],
    ["owner", "member", true],
    ["owner", "owner", false],
    ["admin", "member", true],
    ["admin", "admin", false],
    ["admin", "owner", false],
    ["member", "member", false],
  ] as const)(
    "%s исключает %s — %s",
    (role: WorkspaceRole, target: WorkspaceRole, expected) => {
      expect(canRemoveMember(role, target)).toBe(expected);
    },
  );
});
