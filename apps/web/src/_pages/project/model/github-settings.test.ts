import { describe, expect, it } from "vitest";

import { ApiError } from "@/shared/api";

import {
  buildGithubAccountLinkUrl,
  fromStatusSelectValue,
  GITHUB_NO_STATUS_VALUE,
  githubAccountResultMessage,
  githubResultVariant,
  githubSettingsErrorMessage,
  resolveActiveInstallationId,
  statusSelectOptions,
  toStatusSelectValue,
} from "./github-settings";

describe("githubSettingsErrorMessage", () => {
  it("переводит коды ошибок контракта", () => {
    expect(
      githubSettingsErrorMessage(
        new ApiError(403, { errorCode: "github_authorization_required" }),
      ),
    ).toBe("Подключите GitHub-аккаунт и повторите действие");
    expect(
      githubSettingsErrorMessage(
        new ApiError(409, { errorCode: "github_repository_taken" }),
      ),
    ).toBe("Этот репозиторий уже подключён к другому проекту");
    expect(
      githubSettingsErrorMessage(
        new ApiError(404, { errorCode: "github_installation_not_found" }),
      ),
    ).toBe("Установка GitHub не найдена или недоступна");
    expect(
      githubSettingsErrorMessage(
        new ApiError(503, { errorCode: "github_not_configured" }),
      ),
    ).toBe("GitHub App не настроен на сервере");
  });

  it("сообщает о сетевой ошибке и общих статусах", () => {
    expect(githubSettingsErrorMessage(new Error("offline"))).toBe(
      "Нет сети, попробуйте позже",
    );
    expect(githubSettingsErrorMessage(new ApiError(403, {}))).toBe(
      "Недостаточно прав для этого действия",
    );
    expect(githubSettingsErrorMessage(new ApiError(400, {}))).toBe(
      "Проверьте введённые данные",
    );
  });
});

describe("github account link", () => {
  it("строит ссылку с закодированным returnTo на страницу GitHub", () => {
    const href = buildGithubAccountLinkUrl("/ws/projects/pr/github");
    const url = new URL(href);
    expect(url.pathname).toBe("/api/auth/github/link");
    expect(url.searchParams.get("returnTo")).toBe("/ws/projects/pr/github");
  });

  it("различает результат подключения", () => {
    expect(githubAccountResultMessage("connected")).toBe(
      "GitHub-аккаунт подключён.",
    );
    expect(githubAccountResultMessage("access_denied")).toBe(
      "Подключение GitHub отменено: доступ не предоставлен.",
    );
    expect(githubAccountResultMessage("__proto__")).toBeNull();
    expect(githubResultVariant("connected")).toBe("success");
    expect(githubResultVariant("oauth_failed")).toBe("destructive");
    expect(githubResultVariant("unknown")).toBeNull();
  });
});

describe("status select helpers", () => {
  it("добавляет вариант «Не менять» и преобразует значения", () => {
    const options = statusSelectOptions([
      { id: "status-1", name: "На проверке" },
    ]);
    expect(options).toEqual([
      { value: GITHUB_NO_STATUS_VALUE, label: "Не менять" },
      { value: "status-1", label: "На проверке" },
    ]);
    expect(toStatusSelectValue(null)).toBe(GITHUB_NO_STATUS_VALUE);
    expect(toStatusSelectValue("status-1")).toBe("status-1");
    expect(fromStatusSelectValue(GITHUB_NO_STATUS_VALUE)).toBeNull();
    expect(fromStatusSelectValue("status-1")).toBe("status-1");
  });
});

describe("resolveActiveInstallationId", () => {
  const installations = [{ id: "111" }, { id: "222" }];

  it("выбирает установку из списка, сохранённый выбор или первую", () => {
    expect(
      resolveActiveInstallationId({
        hasGithubAccount: true,
        selectedInstallationId: "222",
        installations,
        installationsLoaded: true,
      }),
    ).toBe("222");
    expect(
      resolveActiveInstallationId({
        hasGithubAccount: true,
        selectedInstallationId: null,
        installations,
        installationsLoaded: true,
      }),
    ).toBe("111");
  });

  it("до загрузки списка сохраняет installationId из Setup URL", () => {
    expect(
      resolveActiveInstallationId({
        hasGithubAccount: true,
        selectedInstallationId: "333",
        installations: [],
        installationsLoaded: false,
      }),
    ).toBe("333");
    expect(
      resolveActiveInstallationId({
        hasGithubAccount: true,
        selectedInstallationId: "333",
        installations: [],
        installationsLoaded: true,
      }),
    ).toBeNull();
  });

  it("без привязанного GitHub-аккаунта установку не выбирает", () => {
    expect(
      resolveActiveInstallationId({
        hasGithubAccount: false,
        selectedInstallationId: "111",
        installations,
        installationsLoaded: true,
      }),
    ).toBeNull();
  });
});
