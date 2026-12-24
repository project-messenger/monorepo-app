import { beforeEach, describe, expect, it } from "vitest";

import type { CreateProjectFormValues } from "./create-project-schema";
import {
  clearProjectDraft,
  readProjectDraft,
  saveProjectDraft,
} from "./project-draft-storage";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const workspaceId = "33333333-3333-4333-8333-333333333333";
const otherWorkspaceId = "44444444-4444-4444-8444-444444444444";

const draft: CreateProjectFormValues = {
  key: "PROJ",
  name: "Проект",
  description: "Описание проекта",
  members: [
    { userId, role: "project_admin" },
    { userId: otherUserId, role: "developer" },
  ],
};

const otherDraft: CreateProjectFormValues = {
  key: "OTHER",
  name: "Другой проект",
  description: "Описание другого проекта",
  members: [{ userId: otherUserId, role: "developer" }],
};

const thirdDraft: CreateProjectFormValues = {
  key: "THIRD",
  name: "Третий проект",
  description: "Описание третьего проекта",
  members: [{ userId, role: "developer" }],
};

function draftStorageKey(user: string, workspace: string): string {
  return `create-project-draft:${user}:${workspace}`;
}

beforeEach(() => {
  window.sessionStorage.clear();
});

describe("saveProjectDraft и readProjectDraft", () => {
  it("сохраняет черновик и читает его для того же пользователя и пространства", () => {
    saveProjectDraft(userId, workspaceId, draft);

    expect(readProjectDraft(userId, workspaceId)).toEqual(draft);
  });

  it("изолирует черновики разных пользователей и разных пространств", () => {
    saveProjectDraft(userId, workspaceId, draft);
    saveProjectDraft(otherUserId, workspaceId, otherDraft);
    saveProjectDraft(userId, otherWorkspaceId, thirdDraft);

    expect(readProjectDraft(userId, workspaceId)).toEqual(draft);
    expect(readProjectDraft(otherUserId, workspaceId)).toEqual(otherDraft);
    expect(readProjectDraft(userId, otherWorkspaceId)).toEqual(thirdDraft);
  });

  it("возвращает undefined для отсутствующего ключа", () => {
    expect(readProjectDraft(userId, workspaceId)).toBeUndefined();
  });

  it("возвращает undefined для повреждённого JSON", () => {
    window.sessionStorage.setItem(
      draftStorageKey(userId, workspaceId),
      "{невалидный json",
    );

    expect(readProjectDraft(userId, workspaceId)).toBeUndefined();
  });

  it("возвращает undefined для JSON неверной структуры", () => {
    window.sessionStorage.setItem(
      draftStorageKey(userId, workspaceId),
      JSON.stringify({
        key: "PROJ",
        name: "Проект",
        description: "Описание проекта",
        members: [{ userId, role: "owner" }],
      }),
    );

    expect(readProjectDraft(userId, workspaceId)).toBeUndefined();
  });
});

describe("clearProjectDraft", () => {
  it("удаляет только черновик нужного пользователя и пространства, оставляя чужой", () => {
    saveProjectDraft(userId, workspaceId, draft);
    saveProjectDraft(otherUserId, workspaceId, otherDraft);
    saveProjectDraft(userId, otherWorkspaceId, thirdDraft);

    clearProjectDraft(userId, workspaceId);

    expect(readProjectDraft(userId, workspaceId)).toBeUndefined();
    expect(readProjectDraft(otherUserId, workspaceId)).toEqual(otherDraft);
    expect(readProjectDraft(userId, otherWorkspaceId)).toEqual(thirdDraft);
  });

  it("удаляет черновик, если сохранённый совпадает с ожидаемым снимком", () => {
    saveProjectDraft(userId, workspaceId, draft);
    const expectedDraft: CreateProjectFormValues = {
      ...draft,
      members: (draft.members ?? []).map((member) => ({ ...member })),
    };

    clearProjectDraft(userId, workspaceId, expectedDraft);

    expect(readProjectDraft(userId, workspaceId)).toBeUndefined();
  });

  it("сохраняет более свежий черновик, если его поля отличаются от ожидаемых", () => {
    const updatedDraft: CreateProjectFormValues = {
      ...draft,
      name: "Обновлённый проект",
    };
    saveProjectDraft(userId, workspaceId, updatedDraft);

    clearProjectDraft(userId, workspaceId, draft);

    expect(readProjectDraft(userId, workspaceId)).toEqual(updatedDraft);
  });

  it("сохраняет черновик, если отличаются только участники", () => {
    const updatedDraft: CreateProjectFormValues = {
      ...draft,
      members: [
        { userId, role: "project_admin" },
        { userId: otherUserId, role: "project_admin" },
      ],
    };
    saveProjectDraft(userId, workspaceId, updatedDraft);

    clearProjectDraft(userId, workspaceId, draft);

    expect(readProjectDraft(userId, workspaceId)).toEqual(updatedDraft);
  });

  it("не бросает исключение, если черновика нет, и оставляет чтение пустым", () => {
    expect(() => clearProjectDraft(userId, workspaceId, draft)).not.toThrow();

    expect(readProjectDraft(userId, workspaceId)).toBeUndefined();
  });
});
