"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  getGithubTaskPullRequestsControllerFindForTaskQueryKey,
  useGithubTaskPullRequestsControllerLink,
  useGithubTaskPullRequestsControllerUnlink,
} from "@/shared/api";

import { TASK_PRS_TEXTS, taskPullRequestsErrorMessage } from "./task-prs";

function useInvalidateTaskPullRequests(
  workspaceId: string,
  projectId: string,
  taskId: string,
) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: getGithubTaskPullRequestsControllerFindForTaskQueryKey(
        workspaceId,
        projectId,
        taskId,
      ),
    });
}

function useLinkTaskPullRequest(
  workspaceId: string,
  projectId: string,
  taskId: string,
) {
  const invalidate = useInvalidateTaskPullRequests(
    workspaceId,
    projectId,
    taskId,
  );
  const mutation = useGithubTaskPullRequestsControllerLink({
    mutation: { onSuccess: () => invalidate() },
  });

  const link = async (url: string): Promise<string | null> => {
    try {
      await mutation.mutateAsync({
        id: workspaceId,
        projectId,
        taskId,
        data: { url },
      });
      toast.success(TASK_PRS_TEXTS.linkedToast);
      return null;
    } catch (error) {
      return taskPullRequestsErrorMessage(error);
    }
  };

  return { link, isPending: mutation.isPending };
}

function useUnlinkTaskPullRequest(
  workspaceId: string,
  projectId: string,
  taskId: string,
) {
  const invalidate = useInvalidateTaskPullRequests(
    workspaceId,
    projectId,
    taskId,
  );
  const mutation = useGithubTaskPullRequestsControllerUnlink({
    mutation: { onSuccess: () => invalidate() },
  });

  const unlink = async (pullRequestId: string): Promise<string | null> => {
    try {
      await mutation.mutateAsync({
        id: workspaceId,
        projectId,
        taskId,
        pullRequestId,
      });
      toast.success(TASK_PRS_TEXTS.unlinkedToast);
      return null;
    } catch (error) {
      return taskPullRequestsErrorMessage(error);
    }
  };

  return { unlink, isPending: mutation.isPending };
}

export { useLinkTaskPullRequest, useUnlinkTaskPullRequest };
