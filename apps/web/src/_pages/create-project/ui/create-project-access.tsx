"use client";

import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { Typography } from "@/shared/ui/typography";

import { createProjectErrorMessage } from "../model/error-messages";
import { useCreateProjectAccess } from "../model/use-create-project-access";
import { AfterCreatePanel } from "./after-create-panel";
import { CreateProjectForm } from "./create-project-form";

// Тексты состояний страницы «Создание проекта»: загрузка, ошибки и отсутствие прав.
const LOADING_WORKSPACE_TEXT = "Загружаем пространство…";
const WORKSPACE_ERROR_TITLE = "Не удалось загрузить пространство";
const NO_ACCESS_TITLE = "Недостаточно прав";
const NO_ACCESS_DESCRIPTION =
  "Создавать проекты могут владелец и администратор пространства.";
const MEMBERS_ERROR_TITLE = "Не удалось загрузить участников";
const SESSION_ERROR_TITLE = "Не удалось определить пользователя";
const RETRY_LABEL = "Повторить";

type CreateProjectAccessProps = {
  workspaceId: string;
};

/**
 * Тело страницы «Создание проекта»: ждёт данные пространства и участников,
 * проверяет право создавать проект и показывает форму с панелью после создания.
 */
function CreateProjectAccess(props: CreateProjectAccessProps) {
  const { workspaceId } = props;

  const {
    canCreate,
    members,
    isWorkspaceLoading,
    isSessionLoading,
    isMembersLoading,
    workspaceError,
    membersError,
    sessionError,
    refetchSession,
  } = useCreateProjectAccess(workspaceId);

  const isWorkspaceError = workspaceError !== null;
  const hasMembersError = membersError !== null;
  const hasSessionError = sessionError !== null;
  const isLoading = isWorkspaceLoading || isSessionLoading;

  if (isLoading) {
    return (
      <Card>
        <CardContent>
          <Typography as="p" className="text-muted-foreground">
            {LOADING_WORKSPACE_TEXT}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  if (isWorkspaceError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{WORKSPACE_ERROR_TITLE}</AlertTitle>
        <AlertDescription>
          {createProjectErrorMessage(workspaceError)}
        </AlertDescription>
      </Alert>
    );
  }

  // Без пользователя нельзя исключить создателя из выбора: форму не показываем.
  if (hasSessionError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{SESSION_ERROR_TITLE}</AlertTitle>
        <AlertDescription>
          {createProjectErrorMessage(sessionError)}
        </AlertDescription>
        <Button type="button" variant="outline" onClick={refetchSession}>
          {RETRY_LABEL}
        </Button>
      </Alert>
    );
  }

  if (!canCreate) {
    return (
      <Alert variant="warning">
        <AlertTitle>{NO_ACCESS_TITLE}</AlertTitle>
        <AlertDescription>{NO_ACCESS_DESCRIPTION}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div className="grid gap-6">
        {hasMembersError && (
          <Alert variant="destructive">
            <AlertTitle>{MEMBERS_ERROR_TITLE}</AlertTitle>
            <AlertDescription>
              {createProjectErrorMessage(membersError)}
            </AlertDescription>
          </Alert>
        )}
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
