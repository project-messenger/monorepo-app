"use client";

import {
  useProjectMembersControllerFindAll,
  useSession,
  useTasksControllerFindStatuses,
} from "@/shared/api";
import type { ProjectMember, TaskStatus } from "@/shared/api";
import { useProjectPageData } from "@/entities/project";

import { AUTHOR_FALLBACK, PROJECT_HINT_SUFFIX } from "../config/create-task";
import { statusesLoadErrorMessage } from "./error-messages";

const EMPTY_STATUSES: readonly TaskStatus[] = [];
const EMPTY_MEMBERS: readonly ProjectMember[] = [];

export function useCreateTaskPageData(workspaceId: string, projectId: string) {
  const project = useProjectPageData(workspaceId, projectId);
  const { isProjectMember } = project;
  const sessionQuery = useSession();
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

  const projectHintText = project.isProjectMember
    ? `${project.projectName} · ${PROJECT_HINT_SUFFIX}`
    : null;

  function onRetryStatuses() {
    void statusesQuery.refetch();
  }

  function onRetryMembers() {
    void membersQuery.refetch();
  }

  return {
    workspaceId,
    projectId,
    ...project,
    projectHintText,
    authorName,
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
    initialStatusId: statuses[0]?.id ?? "",
    members,
    membersIsPending: isProjectMember && membersQuery.isPending,
    membersIsError:
      isProjectMember &&
      membersQuery.isError &&
      membersQuery.data === undefined,

    onRetryStatuses,
    onRetryMembers,
  };
}
