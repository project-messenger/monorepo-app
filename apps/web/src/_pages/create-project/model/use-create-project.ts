"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { CreateProjectRequest } from "@/shared/api";
import {
  getProjectsControllerFindAllQueryKey,
  useProjectsControllerCreate,
} from "@/shared/api";

import type { CreateProjectData } from "./create-project-schema";
import { createProjectErrorMessage } from "./error-messages";

// Пустые необязательные поля не отправляем, чтобы контракт видел их
// отсутствующими, а не пустыми. Описание необязательно, и после тримминга
// пустая строка означает отсутствие: `"   "` не должно уходить в запрос.
function toCreateProjectRequest(data: CreateProjectData): CreateProjectRequest {
  const description = data.description?.trim() || undefined;

  return {
    ...data,
    description,
    members: data.members?.length ? data.members : undefined,
  };
}

/**
 * Хук создания проекта в пространстве: мутация через сгенерированный
 * `useProjectsControllerCreate`, ошибка — toast, успех — `true`.
 * Переход и toast об успехе делает компонент: этот хук их не трогает,
 * чтобы следующий шаг сам решал, куда вести после создания.
 *
 * Сайдбар пространства грузит список проектов тем же запросом
 * (use-sidebar-nav-data), поэтому после создания сбрасываем его ключ — иначе
 * новый проект появится в сайдбаре только после refetch по staleTime.
 */
function useCreateProject(workspaceId: string): {
  createProject: (data: CreateProjectData) => Promise<boolean>;
  isPending: boolean;
} {
  const createMutation = useProjectsControllerCreate();
  const queryClient = useQueryClient();

  const createProject = async (data: CreateProjectData) => {
    try {
      await createMutation.mutateAsync({
        id: workspaceId,
        data: toCreateProjectRequest(data),
      });
      await queryClient.invalidateQueries({
        queryKey: getProjectsControllerFindAllQueryKey(workspaceId),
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
