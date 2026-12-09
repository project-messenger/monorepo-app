"use client";

import { toast } from "sonner";

import type { CreateProjectRequest } from "@/shared/api";
import { useProjectsControllerCreate } from "@/shared/api";

import type { CreateProjectData } from "./create-project-schema";
import { createProjectErrorMessage } from "./error-messages";

// Пустые необязательные поля не отправляем, чтобы контракт видел их
// отсутствующими, а не пустыми. Описание необязательно, и после тримминга
// пустая строка означает отсутствие: `"   "` не должно уходить в запрос.
function toCreateProjectRequest(data: CreateProjectData): CreateProjectRequest {
  const description = data.description?.trim();

  return {
    ...data,
    description: description ? description : undefined,
    members: data.members?.length ? data.members : undefined,
  };
}

/**
 * Хук создания проекта в пространстве: мутация через сгенерированный
 * `useProjectsControllerCreate`, ошибка — toast, успех — `true`.
 * Переход и toast об успехе делает компонент: этот хук их не трогает,
 * чтобы следующий шаг сам решал, куда вести после создания.
 *
 * Инвалидация списка проектов не нужна: сайдбар пространства его не
 * запрашивает (см. use-workspace-sidebar-data).
 */
function useCreateProject(workspaceId: string): {
  createProject: (data: CreateProjectData) => Promise<boolean>;
  isPending: boolean;
} {
  const createMutation = useProjectsControllerCreate();

  const createProject = async (data: CreateProjectData) => {
    try {
      await createMutation.mutateAsync({
        id: workspaceId,
        data: toCreateProjectRequest(data),
      });
      return true;
    } catch (error) {
      toast.error(createProjectErrorMessage(error));
      return false;
    }
  };

  return { createProject, isPending: createMutation.isPending };
}

export { useCreateProject };
