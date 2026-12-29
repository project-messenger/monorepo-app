import { describe, expect, it } from "vitest";

import { ApiError } from "@/shared/api";

import {
  buildGithubAccountLinkUrl,
  buildGithubConnectionUpdate,
  fromStatusSelectValue,
  GITHUB_NO_STATUS_VALUE,
  githubAccountResultForViewer,
  githubAccountResultMessage,
  githubAccountReturnToPath,
  githubResultVariant,
  githubSettingsErrorMessage,
  githubSettingsUrlWithoutResult,
  isGithubAuthorizationRequiredError,
  isGithubConnectionConflictError,
  isGithubConnectionNotFoundError,
  isGithubSettingsOutdatedError,
  resolveActiveInstallationId,
  statusSelectOptions,
  toStatusSelectValue,
  type GithubConnectionDraft,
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
        new ApiError(409, { errorCode: "github_connection_conflict" }),
      ),
    ).toBe(
      "Подключение уже изменилось, загружены актуальные настройки. Проверьте их и повторите действие",
    );
    expect(
      githubSettingsErrorMessage(
        new ApiError(403, { errorCode: "github_installation_access_denied" }),
      ),
    ).toBe(
      "GitHub отказал в доступе к выбранной установке. Выберите другую установку или проверьте доступ приложения в GitHub",
    );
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

  it("распознаёт необходимость заново подключить GitHub", () => {
    expect(
      isGithubAuthorizationRequiredError(
        new ApiError(403, { errorCode: "github_authorization_required" }),
      ),
    ).toBe(true);
    expect(
      isGithubAuthorizationRequiredError(
        new ApiError(403, { errorCode: "github_installation_access_denied" }),
      ),
    ).toBe(false);
    expect(isGithubAuthorizationRequiredError(new Error("offline"))).toBe(
      false,
    );
  });

  it("распознаёт конфликт версии подключения", () => {
    expect(
      isGithubConnectionConflictError(
        new ApiError(409, { errorCode: "github_connection_conflict" }),
      ),
    ).toBe(true);
    expect(
      isGithubConnectionConflictError(
        new ApiError(409, { errorCode: "github_repository_taken" }),
      ),
    ).toBe(false);
    expect(isGithubConnectionConflictError(new Error("offline"))).toBe(false);
  });

  it("распознаёт отключённое подключение как устаревшие настройки", () => {
    const notConnected = new ApiError(404, {
      errorCode: "github_not_connected",
    });
    expect(isGithubConnectionNotFoundError(notConnected)).toBe(true);
    expect(
      isGithubConnectionNotFoundError(
        new ApiError(409, { errorCode: "github_connection_conflict" }),
      ),
    ).toBe(false);
    expect(isGithubSettingsOutdatedError(notConnected)).toBe(true);
    expect(
      isGithubSettingsOutdatedError(
        new ApiError(409, { errorCode: "github_connection_conflict" }),
      ),
    ).toBe(true);
    expect(
      isGithubSettingsOutdatedError(
        new ApiError(409, { errorCode: "github_repository_taken" }),
      ),
    ).toBe(false);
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

  it("не подтверждает успех OAuth без текущей привязки аккаунта", () => {
    expect(
      githubAccountResultForViewer("connected", {
        githubLogin: null,
        githubLinked: false,
        hasPassword: true,
      }),
    ).toBeNull();
    expect(
      githubAccountResultForViewer("connected", {
        githubLogin: null,
        githubLinked: true,
        hasPassword: true,
      }),
    ).toBeNull();
    expect(
      githubAccountResultForViewer("connected", {
        githubLogin: "octocat",
        githubLinked: true,
        hasPassword: true,
      }),
    ).toEqual({ text: "GitHub-аккаунт подключён.", variant: "success" });
    expect(
      githubAccountResultForViewer("access_denied", {
        githubLogin: null,
        githubLinked: false,
        hasPassword: true,
      }),
    ).toEqual({
      text: "Подключение GitHub отменено: доступ не предоставлен.",
      variant: "destructive",
    });
  });

  it("убирает результат OAuth из адреса настроек, сохраняя остальные параметры", () => {
    expect(
      githubSettingsUrlWithoutResult(
        "/ws/projects/pr/github",
        "?github=another_account_linked",
      ),
    ).toBe("/ws/projects/pr/github");
    expect(
      githubSettingsUrlWithoutResult(
        "/ws/projects/pr/github",
        "?github=another_account_linked&installationId=123",
        "#settings",
      ),
    ).toBe("/ws/projects/pr/github?installationId=123#settings");
  });

  it("показывает понятные ошибки конфликта привязки GitHub", () => {
    expect(githubAccountResultMessage("account_linked_elsewhere")).toBe(
      "Этот GitHub-аккаунт уже привязан к другому пользователю. Отвяжите его в том аккаунте или подключите другой GitHub.",
    );
    expect(githubAccountResultMessage("another_account_linked")).toBe(
      "К вашему профилю уже привязан другой GitHub-аккаунт. Сначала отвяжите его, затем подключите новый.",
    );
    expect(githubResultVariant("account_linked_elsewhere")).toBe("destructive");
    expect(githubResultVariant("another_account_linked")).toBe("destructive");
  });

  it("сохраняет ID установки в returnTo страницы настроек", () => {
    expect(githubAccountReturnToPath("ws", "pr")).toBe(
      "/ws/projects/pr/github",
    );
    expect(githubAccountReturnToPath("ws", "pr", "123456789")).toBe(
      "/ws/projects/pr/github?installationId=123456789",
    );
  });
});

describe("buildGithubConnectionUpdate", () => {
  const connection = {
    id: "6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c",
    version: 3,
    repository: {
      id: "123",
      fullName: "octo/messenger",
      isPrivate: true,
      defaultBranch: "main",
      htmlUrl: "https://github.com/octo/messenger",
    },
    channelId: "channel-1",
    autoTransitions: {
      openedStatusId: "status-open",
      reopenedStatusId: "status-open",
      mergedStatusId: "status-done",
      closedStatusId: null,
    },
    createdAt: "2026-12-22T10:00:00Z",
    updatedAt: "2026-12-22T10:00:00Z",
  };
  const expected = {
    expectedConnectionId: connection.id,
    expectedVersion: connection.version,
  };
  const draft: GithubConnectionDraft = {
    channelId: "channel-1",
    autoTransitions: { ...connection.autoTransitions },
  };

  it("не отправляет неизменённые поля", () => {
    expect(buildGithubConnectionUpdate(connection, draft)).toBeNull();
    expect(
      buildGithubConnectionUpdate(connection, {
        ...draft,
        channelId: "channel-2",
        autoTransitions: { ...draft.autoTransitions, mergedStatusId: null },
      }),
    ).toEqual({
      ...expected,
      channelId: "channel-2",
      autoTransitions: { mergedStatusId: null },
    });
  });

  it("отправляет только изменённые переходы, включая явный null", () => {
    expect(
      buildGithubConnectionUpdate(connection, {
        ...draft,
        autoTransitions: {
          ...draft.autoTransitions,
          closedStatusId: "status-closed",
        },
      }),
    ).toEqual({
      ...expected,
      autoTransitions: { closedStatusId: "status-closed" },
    });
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
