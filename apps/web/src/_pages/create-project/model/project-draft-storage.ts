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

/** Удалить сохранённый черновик. */
function clearProjectDraft(userId: string, workspaceId: string): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.sessionStorage.removeItem(draftStorageKey(userId, workspaceId));
  } catch {
    return;
  }
}

export { readProjectDraft, saveProjectDraft, clearProjectDraft };
