"use client";

import {
  useProjectMembersControllerFindAll,
  useProjectsControllerFindOne,
  useSession,
  useTasksControllerFindStatuses,
  useWorkspacesControllerFindMine,
} from "@/shared/api";
import type { ProjectMember, TaskStatus } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import {
  AUTHOR_FALLBACK,
  PROJECT_FALLBACK_LABEL,
  PROJECT_HINT_SUFFIX,
  WORKSPACE_FALLBACK_LABEL,
} from "../config/create-task";
import {
  projectLoadErrorMessage,
  statusesLoadErrorMessage,
} from "./error-messages";

const EMPTY_STATUSES: readonly TaskStatus[] = [];
const EMPTY_MEMBERS: readonly ProjectMember[] = [];

export function useCreateTaskPageData(workspaceId: string, projectId: string) {
  const projectQuery = useProjectsControllerFindOne(workspaceId, projectId);
  const workspacesQuery = useWorkspacesControllerFindMine();
  const sessionQuery = useSession();
  const isProjectMember =
    projectQuery.data !== undefined && projectQuery.data.role !== null;
  const statusesQuery = useTasksControllerFindStatuses(workspaceId, projectId, {
    query: { enabled: isProjectMember },
  });
  const membersQuery = useProjectMembersControllerFindAll(
    workspaceId,
    projectId,
    { query: { enabled: isProjectMember } },
  );

  const statuses = statusesQuery.data ?? EMPTY_STATUSES;
  const members = membersQuery.data ?? EMPTY_MEMBERS;
  const authorName = sessionQuery.data?.name ?? AUTHOR_FALLBACK;

  const workspace = workspacesQuery.data?.find(
    (item) => item.id === workspaceId,
  );
  let workspaceLabel = WORKSPACE_FALLBACK_LABEL;
  if (workspace !== undefined) {
    workspaceLabel = workspace.name;
  }

  const projectNameValue = projectQuery.data?.name;
  let projectName = PROJECT_FALLBACK_LABEL;
  if (projectNameValue !== undefined && projectNameValue !== "") {
    projectName = projectNameValue;
  }

  let projectHintText: string | null = null;
  if (projectQuery.data !== undefined) {
    projectHintText = `${projectQuery.data.name} · ${PROJECT_HINT_SUFFIX}`;
  }

  function onRetryProject() {
    void projectQuery.refetch();
  }

  function onRetryStatuses() {
    void statusesQuery.refetch();
  }

  function onRetryMembers() {
    void membersQuery.refetch();
  }

  return {
    workspaceId,
    projectId,
    workspaceLabel,
    projectName,
    projectHintText,
    projectHref: ROUTES.workspaceProject(workspaceId, projectId),
    authorName,
    isProjectMember,
    isProjectPending: projectQuery.isPending,
    isProjectError: projectQuery.isError && projectQuery.data === undefined,
    projectErrorMessage: projectLoadErrorMessage(projectQuery.error),
    isNonMember:
      projectQuery.data !== undefined && projectQuery.data.role === null,
    isStatusesPending: isProjectMember && statusesQuery.isPending,
    isStatusesError:
      isProjectMember &&
      statusesQuery.isError &&
      statusesQuery.data === undefined,
    statusesErrorMessage: statusesLoadErrorMessage(statusesQuery.error),
    statuses,
    isStatusesEmpty:
      isProjectMember &&
      statusesQuery.data !== undefined &&
      statuses.length === 0,
    isFormReady:
      isProjectMember && statusesQuery.isSuccess && statuses.length > 0,
    initialStatusId: statuses[0]?.id ?? "",
    members,
    membersIsPending: isProjectMember && membersQuery.isPending,
    membersIsError:
      isProjectMember &&
      membersQuery.isError &&
      membersQuery.data === undefined,
    onRetryProject,
    onRetryStatuses,
    onRetryMembers,
  };
}
