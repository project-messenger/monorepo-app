"use client";

import { useEffect, useRef } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { useSession } from "@/shared/api";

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

// Пока права на создание неизвестны или отсутствуют, `canSubmit` равно `false`.
function useCreateProjectForm(workspaceId: string, canCreate: boolean) {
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

  useEffect(() => {
    if (userId === undefined) return;

    const key = `${userId}:${workspaceId}`;
    if (loadedKeyRef.current !== key) {
      const hadKey = loadedKeyRef.current !== null;
      loadedKeyRef.current = key;
      const draft = readProjectDraft(userId, workspaceId);
      if (draft !== undefined) {
        form.reset(draft);
        return;
      }
      if (hadKey) {
        // Смена пространства или пользователя без черновика: сбрасываем чужие значения.
        form.reset(defaultProjectValues);
        return;
      }
      // На первом монтировании без черновика не сбрасываем ранний ввод.
    }

    saveProjectDraft(userId, workspaceId, values);
  }, [form, userId, workspaceId, values]);

  async function onSubmit(data: CreateProjectData) {
    const created = await createProject(data);

    // Ошибку уже показал хук мутации, поэтому здесь только успех.
    if (!created) return;
    if (userId !== undefined) {
      clearProjectDraft(userId, workspaceId);
    }
    toast.success(CREATE_PROJECT_SUCCESS_MESSAGE);
    router.push(afterCreateRoute(workspaceId));
  }

  // Отмена ведёт на ту же страницу, что и успешное создание: «Команда и доступ».
  function onCancel() {
    // Отмена осознанно сбрасывает черновик.
    if (userId !== undefined) {
      clearProjectDraft(userId, workspaceId);
    }
    router.push(afterCreateRoute(workspaceId));
  }

  return {
    canSubmit,
    form,
    onSubmit: form.handleSubmit(onSubmit),
    onCancel,
    isPending,
  };
}

export { useCreateProjectForm, CREATE_PROJECT_SUCCESS_MESSAGE };
