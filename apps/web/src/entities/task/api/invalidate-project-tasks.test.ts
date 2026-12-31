import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import {
  getBoardControllerFindBoardQueryKey,
  getTasksControllerFindAllQueryKey,
} from "@/shared/api";

import { invalidateProjectTasks } from "./invalidate-project-tasks";

const WORKSPACE_ID = "6f1c1c3e-0000-4000-8000-000000000001";
const PROJECT_ID = "6f1c1c3e-0000-4000-8000-000000000002";
const OTHER_PROJECT_ID = "6f1c1c3e-0000-4000-8000-000000000003";

describe("invalidateProjectTasks", () => {
  it("инвалидирует кэш списка задач (все варианты ключа) и доски целевого проекта", async () => {
    const queryClient = new QueryClient();

    const baseListKey = getTasksControllerFindAllQueryKey(
      WORKSPACE_ID,
      PROJECT_ID,
    );
    const filteredListKey: readonly unknown[] = [
      ...baseListKey,
      { archived: true },
    ];
    const boardKey = getBoardControllerFindBoardQueryKey(
      WORKSPACE_ID,
      PROJECT_ID,
    );

    queryClient.setQueryData(baseListKey, []);
    queryClient.setQueryData(filteredListKey, []);
    queryClient.setQueryData(boardKey, {});

    await invalidateProjectTasks(queryClient, WORKSPACE_ID, PROJECT_ID);

    expect(queryClient.getQueryState(baseListKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(filteredListKey)?.isInvalidated).toBe(
      true,
    );
    expect(queryClient.getQueryState(boardKey)?.isInvalidated).toBe(true);
  });

  it("не трогает кэш задач и доски другого проекта и посторонние ключи", async () => {
    const queryClient = new QueryClient();

    const targetListKey = getTasksControllerFindAllQueryKey(
      WORKSPACE_ID,
      PROJECT_ID,
    );
    const otherProjectListKey = getTasksControllerFindAllQueryKey(
      WORKSPACE_ID,
      OTHER_PROJECT_ID,
    );
    const otherProjectBoardKey = getBoardControllerFindBoardQueryKey(
      WORKSPACE_ID,
      OTHER_PROJECT_ID,
    );
    const unrelatedKey = ["unrelated-query"];

    queryClient.setQueryData(targetListKey, []);
    queryClient.setQueryData(otherProjectListKey, []);
    queryClient.setQueryData(otherProjectBoardKey, {});
    queryClient.setQueryData(unrelatedKey, null);

    await invalidateProjectTasks(queryClient, WORKSPACE_ID, PROJECT_ID);

    expect(queryClient.getQueryState(targetListKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherProjectListKey)?.isInvalidated).toBe(
      false,
    );
    expect(queryClient.getQueryState(otherProjectBoardKey)?.isInvalidated).toBe(
      false,
    );
    expect(queryClient.getQueryState(unrelatedKey)?.isInvalidated).toBe(false);
  });
});
