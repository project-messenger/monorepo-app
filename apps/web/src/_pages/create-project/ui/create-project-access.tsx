"use client";

import { useEffect } from "react";
import { toast } from "sonner";

import { AfterCreatePanel } from "./after-create-panel";
import { CreateProjectForm } from "./create-project-form";
import { createProjectErrorMessage } from "../model/error-messages";
import { useCreateProjectAccess } from "../model/use-create-project-access";

// Тексты toast страницы «Создание проекта»: ошибки загрузки и прав не заменяют форму.
const WORKSPACE_ERROR_TOAST_PREFIX = "Не удалось загрузить пространство: ";
const SESSION_ERROR_TOAST_PREFIX = "Не удалось определить пользователя: ";
const MEMBERS_ERROR_TOAST_PREFIX = "Не удалось загрузить участников: ";
const NO_ACCESS_TOAST =
  "Создавать проекты могут владелец и администратор пространства";

type CreateProjectAccessProps = {
  workspaceId: string;
};

/**
 * Тело страницы «Создание проекта»: форма и панель рисуются всегда.
 * Ошибки загрузки и отсутствие прав выводятся toast, а не заменяют форму.
 * Участники без загрузки не блокируют форму: пикер показывает свою ошибку.
 */
function CreateProjectAccess(props: CreateProjectAccessProps) {
  const { workspaceId } = props;

  const {
    canCreate,
    members,
    isMembersLoading,
    isWorkspaceLoading,
    isSessionLoading,
    workspaceError,
    membersError,
    sessionError,
  } = useCreateProjectAccess(workspaceId);

  const isAccessKnown = !isWorkspaceLoading && !isSessionLoading;
  const isWithoutAccess = isAccessKnown && !canCreate;

  const isWorkspaceError = workspaceError !== null;
  const hasMembersError = membersError !== null;
  const hasSessionError = sessionError !== null;

  useEffect(() => {
    if (isWorkspaceError) {
      toast.error(
        `${WORKSPACE_ERROR_TOAST_PREFIX}${createProjectErrorMessage(workspaceError)}`,
      );
    }
  }, [isWorkspaceError, workspaceError]);

  useEffect(() => {
    if (hasSessionError) {
      toast.error(
        `${SESSION_ERROR_TOAST_PREFIX}${createProjectErrorMessage(sessionError)}`,
      );
    }
  }, [hasSessionError, sessionError]);

  useEffect(() => {
    if (hasMembersError) {
      toast.error(
        `${MEMBERS_ERROR_TOAST_PREFIX}${createProjectErrorMessage(membersError)}`,
      );
    }
  }, [hasMembersError, membersError]);

  useEffect(() => {
    if (isWithoutAccess) toast.error(NO_ACCESS_TOAST);
  }, [isWithoutAccess]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div className="grid gap-6">
        <CreateProjectForm
          workspaceId={workspaceId}
          members={members}
          membersLoading={isMembersLoading}
          membersError={hasMembersError}
        />
      </div>
      <AfterCreatePanel />
    </div>
  );
}

export { CreateProjectAccess };
export type { CreateProjectAccessProps };
