"use client";

import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  type CreateProjectData,
  type CreateProjectFormValues,
  createProjectResolver,
} from "./create-project-schema";
import { afterCreateRoute, defaultProjectValues } from "./create-project-form";
import { useCreateProject } from "./use-create-project";

// Текст toast об успехе — зона ответственности этого хука.
const CREATE_PROJECT_SUCCESS_MESSAGE = "Проект создан";

// Пока права на создание неизвестны или отсутствуют, `canSubmit` равно `false`.
function useCreateProjectForm(workspaceId: string, canCreate: boolean) {
  const router = useRouter();
  const { createProject, isPending } = useCreateProject(workspaceId);

  const canSubmit = canCreate && !isPending;

  const form = useForm<CreateProjectFormValues, unknown, CreateProjectData>({
    resolver: createProjectResolver,
    defaultValues: defaultProjectValues,
  });

  async function onSubmit(data: CreateProjectData) {
    const created = await createProject(data);

    // Ошибку уже показал хук мутации, поэтому здесь только успех.
    if (!created) return;
    toast.success(CREATE_PROJECT_SUCCESS_MESSAGE);
    router.push(afterCreateRoute(workspaceId));
  }

  // Отмена ведёт на ту же страницу, что и успешное создание: «Команда и доступ».
  function onCancel() {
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
