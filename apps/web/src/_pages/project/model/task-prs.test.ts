import { describe, expect, it } from "vitest";

import { ApiError } from "@/shared/api";
import { githubTaskPullRequestsControllerLinkBodyUrlMax } from "@/shared/api/generated/model/githubTaskPullRequestsControllerLinkBody.zod";

import {
  pullRequestChecksLabel,
  pullRequestStateBadge,
  pullRequestStateLabel,
  taskPullRequestsErrorMessage,
  validatePullRequestUrl,
} from "./task-prs";

describe("validatePullRequestUrl", () => {
  it("принимает trimmed ссылку по контракту", () => {
    expect(
      validatePullRequestUrl("  https://github.com/octo/messenger/pull/55  "),
    ).toEqual({
      ok: true,
      url: "https://github.com/octo/messenger/pull/55",
    });
  });

  it("отклоняет пустую и слишком длинную ссылку", () => {
    expect(validatePullRequestUrl("   ")).toEqual({
      ok: false,
      message: "Введите ссылку на PR подключённого репозитория",
    });
    const long = `https://github.com/octo/messenger/pull/${"1".repeat(3000)}`;
    const result = validatePullRequestUrl(long);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain(
        String(githubTaskPullRequestsControllerLinkBodyUrlMax),
      );
    }
  });
});

describe("PR presentation helpers", () => {
  it("подписывает состояния и бейджи", () => {
    expect(pullRequestStateLabel("open")).toBe("Открыт");
    expect(pullRequestStateLabel("merged")).toBe("Влит");
    expect(pullRequestStateLabel("closed")).toBe("Закрыт");
    expect(pullRequestStateBadge("merged")).toBe("default");
    expect(pullRequestStateBadge("closed")).toBe("destructive");
  });

  it("подписывает проверки", () => {
    expect(pullRequestChecksLabel(null)).toBe("Проверок пока нет");
    expect(
      pullRequestChecksLabel({
        state: "pending",
        total: 3,
        passed: 1,
        failed: 0,
        pending: 2,
        updatedAt: "2026-12-22T10:00:00Z",
      }),
    ).toBe("Проверки идут (1/3)");
    expect(
      pullRequestChecksLabel({
        state: "failure",
        total: 2,
        passed: 1,
        failed: 1,
        pending: 0,
        updatedAt: "2026-12-22T10:00:00Z",
      }),
    ).toBe("Проверки не пройдены (1/2)");
    expect(
      pullRequestChecksLabel({
        state: "neutral",
        total: 1,
        passed: 0,
        failed: 0,
        pending: 0,
        updatedAt: "2026-12-22T10:00:00Z",
      }),
    ).toBe("Проверки завершены (1)");
  });
});

describe("taskPullRequestsErrorMessage", () => {
  it("переводит коды и статусы", () => {
    expect(
      taskPullRequestsErrorMessage(
        new ApiError(403, { errorCode: "github_authorization_required" }),
      ),
    ).toBe("Подключите GitHub-аккаунт и повторите действие");
    expect(
      taskPullRequestsErrorMessage(
        new ApiError(409, { errorCode: "github_pull_request_already_linked" }),
      ),
    ).toBe("Этот PR уже привязан к задаче");
    expect(
      taskPullRequestsErrorMessage(
        new ApiError(409, { errorCode: "task_archived" }),
      ),
    ).toBe("Задача в архиве: восстановите её, чтобы менять PR");
    expect(taskPullRequestsErrorMessage(new ApiError(404, {}))).toBe(
      "Задача или PR не найдены",
    );
    expect(taskPullRequestsErrorMessage(new Error("offline"))).toBe(
      "Нет сети, попробуйте позже",
    );
  });
});
