"use client";

import { useCallback, useMemo } from "react";
import type { ProjectRole, WorkspaceMember } from "@/shared/api";
import { createProjectRequestMembersMax } from "@/shared/api/generated/model/createProjectRequest.zod";
import { DEFAULT_PROJECT_ROLE } from "./project-roles";

// Операции над списком участников проекта для страницы создания проекта:
// чистые хелперы (тестируются без React) и хук для поля `members` формы.

/** Выбранный участник проекта в терминах контракта `CreateProjectRequest`. */
export type SelectedProjectMember = { userId: string; role: ProjectRole };

/** Копия списка: диалог правит копию, значение формы меняется только по подтверждению. */
function draftFromSelection(
  selected: SelectedProjectMember[],
): SelectedProjectMember[] {
  return [...selected];
}

/** Достигнут ли лимит участников контракта: добавлять новых нельзя. */
function isMembersLimitReached(list: SelectedProjectMember[]): boolean {
  return list.length >= createProjectRequestMembersMax;
}

/**
 * Добавляет участника с ролью по умолчанию, если его нет в списке, и убирает, если есть.
 * Добавление сверх лимита `createProjectRequestMembersMax` не выполняется.
 */
function toggleMemberInList(
  list: SelectedProjectMember[],
  member: WorkspaceMember,
): SelectedProjectMember[] {
  const isSelected = list.some((item) => item.userId === member.userId);
  if (isSelected) return list.filter((item) => item.userId !== member.userId);
  if (isMembersLimitReached(list)) return list;

  return [...list, { userId: member.userId, role: DEFAULT_PROJECT_ROLE }];
}

/** Заменяет роль выбранного участника по его userId. */
function changeSelectedMemberRole(
  list: SelectedProjectMember[],
  userId: string,
  role: ProjectRole,
): SelectedProjectMember[] {
  return list.map((item) =>
    item.userId === userId ? { ...item, role } : item,
  );
}

/** Убирает участника из списка по его userId. */
function removeSelectedMember(
  list: SelectedProjectMember[],
  userId: string,
): SelectedProjectMember[] {
  return list.filter((item) => item.userId !== userId);
}

// Создатель проекта не выбирает сам себя, поэтому скрываем его из списка выбора.
// Пока пользователь не определён, исключить создателя нельзя — выбор недоступен.
function selectableMembers(
  members: WorkspaceMember[],
  currentUserId: string | undefined,
): WorkspaceMember[] {
  if (currentUserId === undefined) {
    return [];
  }

  return members.filter((member) => member.userId !== currentUserId);
}

/** Значение и обработчик поля `members` формы (Controller). */
type UseProjectMembersParams = {
  value: SelectedProjectMember[] | undefined;
  onChange: (value: SelectedProjectMember[]) => void;
};

/** Выбранные участники и действия пикера для поля `members` формы. */
type UseProjectMembersResult = {
  selected: SelectedProjectMember[];
  removeMember: (userId: string) => void;
  commitMembers: (next: SelectedProjectMember[]) => void;
};

/**
 * Привязывает операции над списком участников к полю `members` формы:
 * пикер передаёт `field.value` / `field.onChange` react-hook-form Controller.
 */
function useProjectMembers({
  value,
  onChange,
}: UseProjectMembersParams): UseProjectMembersResult {
  const selected = useMemo(() => value ?? [], [value]);

  const removeMember = useCallback(
    (userId: string) => onChange(removeSelectedMember(selected, userId)),
    [onChange, selected],
  );

  // Подтверждение из диалога: в форму уходит копия списка.
  const commitMembers = useCallback(
    (next: SelectedProjectMember[]) => onChange(draftFromSelection(next)),
    [onChange],
  );

  return { selected, removeMember, commitMembers };
}

export {
  draftFromSelection,
  isMembersLimitReached,
  toggleMemberInList,
  changeSelectedMemberRole,
  removeSelectedMember,
  selectableMembers,
  useProjectMembers,
};
export type { UseProjectMembersParams, UseProjectMembersResult };
