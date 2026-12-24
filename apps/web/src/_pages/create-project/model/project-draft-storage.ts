import { z } from "zod";
import { CreateProjectRequest } from "@/shared/api/generated/model";
import type { CreateProjectFormValues } from "./create-project-schema";

// Черновик формы создания проекта: ключуется пользователем и пространством
// и хранится на вкладку в sessionStorage, поэтому не переживает закрытие вкладки.

const DRAFT_STORAGE_PREFIX = "create-project-draft";

// Схема черновика: только структура полей формы, без границ валидации
// контракта — те остаются в `create-project-schema`. Enum ролей берём из
// сгенерированного контракта, не дублируем.
const projectDraftMemberSchema =
  CreateProjectRequest.shape.members.unwrap().element;

const projectDraftSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  members: z.array(projectDraftMemberSchema),
});

function draftStorageKey(userId: string, workspaceId: string): string {
  return `${DRAFT_STORAGE_PREFIX}:${userId}:${workspaceId}`;
}

/** Прочитать сохранённый черновик; при отсутствии или повреждении данных — undefined. */
function readProjectDraft(
  userId: string,
  workspaceId: string,
): CreateProjectFormValues | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  let raw: string | null;
  try {
    raw = window.sessionStorage.getItem(draftStorageKey(userId, workspaceId));
  } catch {
    return undefined;
  }
  if (raw === null) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }

  const result = projectDraftSchema.safeParse(parsed);
  if (!result.success) {
    return undefined;
  }

  return result.data;
}

/** Сохранить черновик формы в sessionStorage. */
function saveProjectDraft(
  userId: string,
  workspaceId: string,
  draft: CreateProjectFormValues,
): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.sessionStorage.setItem(
      draftStorageKey(userId, workspaceId),
      JSON.stringify(draft),
    );
  } catch {
    return;
  }
}

/** Сравнить черновики по полям формы: отсутствующие описание и участники равны пустым. */
function isSameProjectDraft(
  left: CreateProjectFormValues,
  right: CreateProjectFormValues,
): boolean {
  if (left.key !== right.key || left.name !== right.name) {
    return false;
  }
  if ((left.description ?? "") !== (right.description ?? "")) {
    return false;
  }
  const leftMembers = left.members ?? [];
  const rightMembers = right.members ?? [];
  if (leftMembers.length !== rightMembers.length) {
    return false;
  }
  return leftMembers.every(
    (member, index) =>
      member.userId === rightMembers[index].userId &&
      member.role === rightMembers[index].role,
  );
}

/** Удалить сохранённый черновик; при заданном ожидаемом черновике — только если он совпадает с сохранённым. */
function clearProjectDraft(
  userId: string,
  workspaceId: string,
  expectedDraft?: CreateProjectFormValues,
): void {
  if (typeof window === "undefined") {
    return;
  }

  if (expectedDraft !== undefined) {
    const current = readProjectDraft(userId, workspaceId);
    if (current === undefined || !isSameProjectDraft(current, expectedDraft)) {
      return;
    }
  }

  try {
    window.sessionStorage.removeItem(draftStorageKey(userId, workspaceId));
  } catch {
    return;
  }
}

export { readProjectDraft, saveProjectDraft, clearProjectDraft };
