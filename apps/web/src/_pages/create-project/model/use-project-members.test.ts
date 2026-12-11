import type { WorkspaceMember } from "@/shared/api";
import { createProjectRequestMembersMax } from "@/shared/api/generated/model/createProjectRequest.zod";
import { describe, expect, it } from "vitest";

import { DEFAULT_PROJECT_ROLE } from "./project-roles";
import {
  changeSelectedMemberRole,
  draftFromSelection,
  isMembersLimitReached,
  removeSelectedMember,
  selectableMembers,
  toggleMemberInList,
  type SelectedProjectMember,
} from "./use-project-members";

const alice: WorkspaceMember = {
  userId: "11111111-1111-4111-8111-111111111111",
  name: "Алиса",
  email: "alice@example.com",
  role: "member",
  joinedAt: "2025-01-01T00:00:00Z",
};

const bob: WorkspaceMember = {
  userId: "22222222-2222-4222-8222-222222222222",
  name: "Борис",
  email: "bob@example.com",
  role: "admin",
  joinedAt: "2025-02-02T00:00:00Z",
};

describe("draftFromSelection", () => {
  it("возвращает копию списка: правка копии не меняет исходный массив", () => {
    const selected: SelectedProjectMember[] = [
      { userId: alice.userId, role: DEFAULT_PROJECT_ROLE },
    ];

    const draft = draftFromSelection(selected);
    draft[0] = { userId: bob.userId, role: "project_admin" };

    expect(draft).toHaveLength(1);
    expect(selected).toEqual([
      { userId: alice.userId, role: DEFAULT_PROJECT_ROLE },
    ]);
    expect(draft).not.toBe(selected);
  });
});

describe("toggleMemberInList", () => {
  it("добавляет отсутствующего участника с ролью по умолчанию", () => {
    const result = toggleMemberInList([], alice);

    expect(result).toEqual([
      { userId: alice.userId, role: DEFAULT_PROJECT_ROLE },
    ]);
  });

  it("убирает уже выбранного участника", () => {
    const list: SelectedProjectMember[] = [
      { userId: alice.userId, role: "developer" },
    ];

    const result = toggleMemberInList(list, alice);

    expect(result).toEqual([]);
  });

  it("не дублирует участника при повторном выборе: снять и выбрать снова — ровно одна запись", () => {
    const added = toggleMemberInList([], alice);
    const removed = toggleMemberInList(added, alice);
    const readded = toggleMemberInList(removed, alice);

    expect(readded.filter((item) => item.userId === alice.userId)).toHaveLength(
      1,
    );
  });

  it("не мутирует исходный массив", () => {
    const list: SelectedProjectMember[] = [
      { userId: bob.userId, role: "developer" },
    ];
    const snapshot = [...list];

    toggleMemberInList(list, alice);
    toggleMemberInList(list, bob);

    expect(list).toEqual(snapshot);
  });
});

describe("changeSelectedMemberRole", () => {
  it("меняет роль только целевого участника, остальные и исходный массив не тронуты", () => {
    const list: SelectedProjectMember[] = [
      { userId: alice.userId, role: "developer" },
      { userId: bob.userId, role: "developer" },
    ];
    const snapshot = [...list];

    const result = changeSelectedMemberRole(
      list,
      alice.userId,
      "project_admin",
    );

    expect(result).toEqual([
      { userId: alice.userId, role: "project_admin" },
      { userId: bob.userId, role: "developer" },
    ]);
    expect(list).toEqual(snapshot);
  });
});

describe("removeSelectedMember", () => {
  it("убирает целевого участника, остальные сохраняются, исходный массив не мутируется", () => {
    const list: SelectedProjectMember[] = [
      { userId: alice.userId, role: "developer" },
      { userId: bob.userId, role: "project_admin" },
    ];
    const snapshot = [...list];

    const result = removeSelectedMember(list, alice.userId);

    expect(result).toEqual([{ userId: bob.userId, role: "project_admin" }]);
    expect(list).toEqual(snapshot);
  });
});

describe("selectableMembers", () => {
  it("скрывает участника, совпадающего с текущим пользователем, и сохраняет порядок", () => {
    const members = [alice, bob];

    const result = selectableMembers(members, alice.userId);

    expect(result).toEqual([bob]);
  });

  it("возвращает пустой список, когда текущий пользователь не определён", () => {
    const members = [alice, bob];

    const result = selectableMembers(members, undefined);

    expect(result).toEqual([]);
  });
});

describe("лимит участников", () => {
  const members: WorkspaceMember[] = Array.from(
    { length: 101 },
    (_, index) =>
      ({
        userId: `user-${index}`,
        name: `User ${index}`,
      }) as WorkspaceMember,
  );

  it("не добавляет участника сверх createProjectRequestMembersMax", () => {
    const full = members
      .slice(0, createProjectRequestMembersMax)
      .map((member) => ({ userId: member.userId, role: DEFAULT_PROJECT_ROLE }));
    const result = toggleMemberInList(full, members[100]!);

    expect(result).toHaveLength(createProjectRequestMembersMax);
    expect(isMembersLimitReached(full)).toBe(true);
  });

  it("снятие выбора при достигнутом лимите работает", () => {
    const full = members
      .slice(0, createProjectRequestMembersMax)
      .map((member) => ({ userId: member.userId, role: DEFAULT_PROJECT_ROLE }));
    const result = toggleMemberInList(full, members[0]!);

    expect(result).toHaveLength(createProjectRequestMembersMax - 1);
  });
});
