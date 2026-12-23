"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, type FormEvent } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { getSessionVersion } from "@/features/auth";
import { sessionQueryKey, useSession, type User } from "@/shared/api";

import {
  type CreateProjectData,
  type CreateProjectFormValues,
  createProjectResolver,
} from "./create-project-schema";
import { afterCreateRoute, defaultProjectValues } from "./create-project-form";
import { useCreateProject } from "./use-create-project";
import {
  clearProjectDraft,
  readProjectDraft,
  saveProjectDraft,
} from "./project-draft-storage";

// Текст toast об успехе — зона ответственности этого хука.
const CREATE_PROJECT_SUCCESS_MESSAGE = "Проект создан";

// Пустой черновик не нужно сохранять после завершения формы, но ручная очистка полей сохраняется как раньше.
function hasProjectDraftContent(values: CreateProjectFormValues): boolean {
  return (
    (values.key ?? "") !== "" ||
    (values.name ?? "") !== "" ||
    (values.description ?? "") !== "" ||
    (values.members ?? []).length > 0
  );
}

// Пока права на создание неизвестны или отсутствуют, `canSubmit` равно `false`.
function useCreateProjectForm(workspaceId: string, canCreate: boolean) {
  const queryClient = useQueryClient();
  const sessionVersion = getSessionVersion(queryClient);
  const router = useRouter();
  const { createProject, isPending } = useCreateProject(workspaceId);
  // Сессия из общего кэша, отдельного запроса нет; ключ черновика — пользователь+пространство.
  // Черновик отделён от допуска к форме: `canCreate` ниже не влияет на сохранение.
  const userId = useSession().data?.id;

  const canSubmit = canCreate && !isPending;

  const form = useForm<CreateProjectFormValues, unknown, CreateProjectData>({
    resolver: createProjectResolver,
    defaultValues: defaultProjectValues,
  });

  // `compute` возвращает полные значения формы, а не частичный тип `useWatch` без `name`.
  const values = useWatch({
    control: form.control,
    compute: (formValues) => formValues,
  });
  const loadedKeyRef = useRef<string | null>(null);
  const loadedDraftIdentityRef = useRef<{
    userId: string;
    workspaceId: string;
  } | null>(null);
  const skipEmptyDraftSaveRef = useRef(false);

  useEffect(() => {
    if (userId === undefined) {
      if (loadedKeyRef.current === null) return;
      // Сессия завершена/заменена — даже скрытая форма Activity не должна
      // сохранить старые значения и восстановить их после повторного входа;
      // первый рендер без сессии ранний ввод не сбрасывает.
      const loadedDraftIdentity = loadedDraftIdentityRef.current;
      if (loadedDraftIdentity !== null) {
        clearProjectDraft(
          loadedDraftIdentity.userId,
          loadedDraftIdentity.workspaceId,
        );
      }
      loadedDraftIdentityRef.current = null;
      loadedKeyRef.current = null;
      skipEmptyDraftSaveRef.current = true;
      form.reset(defaultProjectValues);
      return;
    }

    const key = `${sessionVersion}:${userId}:${workspaceId}`;
    if (loadedKeyRef.current !== key) {
      const hadKey = loadedKeyRef.current !== null;
      loadedKeyRef.current = key;
      loadedDraftIdentityRef.current = { userId, workspaceId };
      const draft = readProjectDraft(userId, workspaceId);
      if (draft !== undefined) {
        form.reset(draft);
        return;
      }
      if (hadKey) {
        // Смена пространства, пользователя или сессии без черновика:
        // сбрасываем чужие значения, а сброс по умолчанию не сохраняем.
        skipEmptyDraftSaveRef.current = true;
        form.reset(defaultProjectValues);
        return;
      }
      // На первом монтировании без черновика не сбрасываем ранний ввод.
    }

    if (skipEmptyDraftSaveRef.current && !hasProjectDraftContent(values)) {
      return;
    }

    skipEmptyDraftSaveRef.current = false;
    saveProjectDraft(userId, workspaceId, values);
  }, [form, sessionVersion, userId, workspaceId, values]);

  async function onSubmit(data: CreateProjectData) {
    const currentValues = form.getValues();
    const submittedDraft: CreateProjectFormValues = {
      ...currentValues,
      members: currentValues.members?.map((member) => ({ ...member })),
    };
    const sessionVersionAtSubmit = getSessionVersion(queryClient);
    const userIdAtSubmit = queryClient.getQueryData<User | null>(
      sessionQueryKey,
    )?.id;
    const created = await createProject(data);

    // Ошибку уже показал хук мутации, поэтому здесь только успех.
    if (!created) return;
    const currentSessionVersion = getSessionVersion(queryClient);
    const currentUserId = queryClient.getQueryData<User | null>(
      sessionQueryKey,
    )?.id;
    if (
      currentSessionVersion !== sessionVersionAtSubmit ||
      currentUserId !== userIdAtSubmit
    ) {
      return;
    }
    if (userId !== undefined) {
      clearProjectDraft(userId, workspaceId, submittedDraft);
    }
    skipEmptyDraftSaveRef.current = true;
    form.reset(defaultProjectValues);
    toast.success(CREATE_PROJECT_SUCCESS_MESSAGE);
    router.push(afterCreateRoute(workspaceId));
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void form.handleSubmit(onSubmit)(event);
  }

  // Отмена ведёт на ту же страницу, что и успешное создание: «Команда и доступ».
  function onCancel() {
    // Отмена осознанно сбрасывает черновик.
    if (userId !== undefined) {
      clearProjectDraft(userId, workspaceId);
    }
    skipEmptyDraftSaveRef.current = true;
    form.reset(defaultProjectValues);
    router.push(afterCreateRoute(workspaceId));
  }

  return {
    canSubmit,
    form,
    onSubmit: handleFormSubmit,
    onCancel,
    isPending,
  };
}

export { useCreateProjectForm, CREATE_PROJECT_SUCCESS_MESSAGE };
