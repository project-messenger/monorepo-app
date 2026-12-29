import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  getGithubControllerFindSettingsQueryKey,
} from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";
import {
  GITHUB_SETTINGS_TEXTS,
  githubSettingsErrorMessage,
} from "../model/github-settings";
import { ProjectGithubPage } from "./project-github-page";

const { toastError, toastSuccess } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";
const projectId = "6f1c1c3e-0000-4000-8000-000000000002";
const channelA = "6f1c1c3e-0000-4000-8000-000000000003";
const channelB = "6f1c1c3e-0000-4000-8000-000000000004";
const statusReview = "6f1c1c3e-0000-4000-8000-000000000005";
const statusDone = "6f1c1c3e-0000-4000-8000-000000000006";
const repositoryId = "987654321";
const installationId = "123456789";
const secondInstallationId = "111222333";
const connectionId = "6f1c1c3e-0000-4000-8000-000000000007";
const replacementConnectionId = "6f1c1c3e-0000-4000-8000-000000000008";
const connectionConflictMessage = githubSettingsErrorMessage(
  new ApiError(409, { errorCode: "github_connection_conflict" }),
);
const connectionNotFoundMessage = githubSettingsErrorMessage(
  new ApiError(404, { errorCode: "github_not_connected" }),
);
const repositoryB = {
  id: "123123123",
  fullName: "octo/second",
  isPrivate: false,
  defaultBranch: "master",
  htmlUrl: "https://github.com/octo/second",
};

const project = {
  id: projectId,
  key: "GIT",
  name: "GitHub проект",
  description: "",
  role: "project_admin" as const,
};

const repository = {
  id: repositoryId,
  fullName: "octo/messenger",
  isPrivate: true,
  defaultBranch: "main",
  htmlUrl: "https://github.com/octo/messenger",
};

const channels = [
  {
    id: channelA,
    workspaceId,
    projectId,
    name: "Обсуждения",
    isPrivate: false,
    isMember: true,
    lastChangeSeq: "0",
    lastMessageAt: null,
    createdAt: "2026-12-22T10:00:00Z",
  },
  {
    id: channelB,
    workspaceId,
    projectId,
    name: "Релизы",
    isPrivate: false,
    isMember: true,
    lastChangeSeq: "0",
    lastMessageAt: null,
    createdAt: "2026-12-22T10:00:00Z",
  },
];

const statuses = [
  { id: statusReview, name: "На проверке" },
  { id: statusDone, name: "Готово" },
];

const installations = [
  {
    id: installationId,
    accountLogin: "octocat",
    accountType: "User",
  },
];

function installationsPath() {
  return `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations`;
}

function connection(overrides: Record<string, unknown> = {}) {
  return {
    id: connectionId,
    version: 1,
    repository,
    channelId: channelA,
    autoTransitions: {
      openedStatusId: statusReview,
      reopenedStatusId: statusReview,
      mergedStatusId: statusDone,
      closedStatusId: null,
    },
    createdAt: "2026-12-22T10:00:00Z",
    updatedAt: "2026-12-22T10:00:00Z",
    ...overrides,
  };
}

function settings(overrides: Record<string, unknown> = {}) {
  return {
    configured: true,
    installUrl: "https://github.com/apps/messenger-test/installations/new",
    viewer: { githubLogin: "octocat", githubLinked: true, hasPassword: true },
    connection: null,
    ...overrides,
  };
}

function renderProject(
  options: { installationId?: string; queryClient?: QueryClient } = {},
) {
  const queryClient =
    options.queryClient ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectGithubPage
        workspaceId={workspaceId}
        projectId={projectId}
        initialInstallationId={options.installationId}
      />
    </QueryClientProvider>,
  );
}

describe("ProjectPage GitHub settings", () => {
  beforeEach(() => {
    toastSuccess.mockClear();
    toastError.mockClear();
    window.history.replaceState(null, "", "/");
  });

  it("показывает разработчику проект и не запрашивает настройки GitHub", async () => {
    let githubRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json({ ...project, role: "developer" }),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => {
          githubRequests += 1;
          return HttpResponse.json(settings());
        },
      ),
    );

    renderProject();

    expect(
      await screen.findByRole("heading", {
        name: GITHUB_SETTINGS_TEXTS.title,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(GITHUB_SETTINGS_TEXTS.adminOnly),
    ).toBeInTheDocument();
    expect(screen.queryByText(GITHUB_SETTINGS_TEXTS.accountTitle)).toBeNull();
    expect(githubRequests).toBe(0);
  });

  it("показывает предупреждение о неготовом GitHub App без подключения аккаунта", async () => {
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          HttpResponse.json(
            settings({
              configured: false,
              installUrl: null,
              viewer: {
                githubLogin: null,
                githubLinked: false,
                hasPassword: true,
              },
            }),
          ),
      ),
    );

    renderProject();

    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.notConfigured),
    ).toBeInTheDocument();
    expect(
      screen.getByText(GITHUB_SETTINGS_TEXTS.accountUnavailable),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Подключить GitHub/ }),
    ).toBeNull();
  });

  it("строит ссылку подключения GitHub-аккаунта и не грузит установки без аккаунта", async () => {
    let installationRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          HttpResponse.json(
            settings({
              viewer: {
                githubLogin: null,
                githubLinked: false,
                hasPassword: true,
              },
            }),
          ),
      ),
      http.get(installationsPath(), () => {
        installationRequests += 1;
        return HttpResponse.json(installations);
      }),
    );

    renderProject();
    const link = await screen.findByRole("link", {
      name: /Подключить GitHub/,
    });
    const href = new URL(link.getAttribute("href") ?? "");
    expect(href.pathname).toBe("/api/auth/github/link");
    expect(href.searchParams.get("returnTo")).toBe(
      `/${workspaceId}/projects/${projectId}/github`,
    );
    expect(
      screen.getByText(GITHUB_SETTINGS_TEXTS.installationsAccountRequired),
    ).toBeInTheDocument();
    expect(installationRequests).toBe(0);
  });

  it("показывает отвязку, если привязка есть, но токены GitHub недействительны", async () => {
    let installationRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          HttpResponse.json(
            settings({
              viewer: {
                githubLogin: null,
                githubLinked: true,
                hasPassword: true,
              },
            }),
          ),
      ),
      http.get(installationsPath(), () => {
        installationRequests += 1;
        return HttpResponse.json(installations);
      }),
    );

    renderProject();

    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.accountLinkedWithoutAccess),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Подключить GitHub заново" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Отключить GitHub-аккаунт" }),
    ).toBeInTheDocument();
    expect(installationRequests).toBe(0);
  });

  it("подключает репозиторий из установки и обновляет настройки", async () => {
    let connected = false;
    let createdBody: unknown;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          HttpResponse.json(
            settings({ connection: connected ? connection() : null }),
          ),
      ),
      http.get(installationsPath(), () => HttpResponse.json(installations)),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        async ({ request }) => {
          createdBody = await request.json();
          connected = true;
          return HttpResponse.json(connection(), { status: 201 });
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    const installationSelect = await screen.findByLabelText("Установка GitHub");
    expect(installationSelect).toHaveTextContent("octocat · User");
    const repositorySelect = await screen.findByLabelText("Репозиторий");
    await user.click(repositorySelect);
    await user.click(
      await screen.findByRole("option", { name: /octo\/messenger/ }),
    );
    const channelSelect = await screen.findByLabelText("Канал уведомлений");
    await user.click(channelSelect);
    await user.click(await screen.findByRole("option", { name: "Обсуждения" }));
    await user.click(
      screen.getByRole("button", { name: "Подключить репозиторий" }),
    );

    await waitFor(() => {
      expect(createdBody).toEqual({
        installationId,
        repositoryId,
        channelId: channelA,
      });
    });
    expect(
      await screen.findByRole("heading", {
        name: GITHUB_SETTINGS_TEXTS.connectionTitle,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("octo/messenger")).toBeInTheDocument();
    expect(toastSuccess).toHaveBeenCalledWith("Репозиторий подключён");
  });

  it("сохраняет канал и авто-переходы, затем отключает репозиторий", async () => {
    let disconnected = false;
    let saved = false;
    let updatedBody: unknown;
    let deleteParams: URLSearchParams | undefined;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => {
          let current: ReturnType<typeof connection> | null = connection();
          if (saved) {
            current = connection({
              channelId: channelB,
              version: 2,
              updatedAt: "2026-12-22T10:01:00Z",
            });
          }
          if (disconnected) current = null;
          return HttpResponse.json(settings({ connection: current }));
        },
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.patch(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        async ({ request }) => {
          updatedBody = await request.json();
          saved = true;
          return HttpResponse.json(
            connection({
              channelId: channelB,
              version: 2,
              updatedAt: "2026-12-22T10:01:00Z",
            }),
          );
        },
      ),
      http.delete(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        ({ request }) => {
          deleteParams = new URL(request.url).searchParams;
          disconnected = true;
          return new HttpResponse(null, { status: 204 });
        },
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations`,
        () => HttpResponse.json(installations),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
    );

    const user = userEvent.setup();
    renderProject();

    await screen.findByRole("heading", {
      name: GITHUB_SETTINGS_TEXTS.connectionTitle,
    });
    const channelSelect = await screen.findByLabelText("Канал уведомлений");
    await user.click(channelSelect);
    await user.click(await screen.findByRole("option", { name: "Релизы" }));
    const mergedSelect = await screen.findByLabelText("PR влит");
    await waitFor(() => expect(mergedSelect).toBeEnabled());
    await user.click(mergedSelect);
    await user.click(await screen.findByRole("option", { name: "Не менять" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    await waitFor(() => {
      expect(updatedBody).toEqual({
        expectedConnectionId: connectionId,
        expectedVersion: 1,
        channelId: channelB,
        autoTransitions: { mergedStatusId: null },
      });
    });

    await user.click(
      screen.getByRole("button", { name: "Отключить репозиторий" }),
    );
    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.disconnectConfirmTitle),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Отключить" }));

    await waitFor(() => {
      expect(disconnected).toBe(true);
    });
    expect(deleteParams?.get("expectedConnectionId")).toBe(connectionId);
    expect(deleteParams?.get("expectedVersion")).toBe("2");
    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.installTitle),
    ).toBeInTheDocument();
    expect(toastSuccess).toHaveBeenCalledWith("Репозиторий отключён");
  });

  it("показывает конфликт сохранения и перезагружает актуальные настройки", async () => {
    let conflicted = false;
    let settingsRequests = 0;
    let updatedBody: unknown;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => {
          settingsRequests += 1;
          return HttpResponse.json(
            settings({
              connection: conflicted
                ? connection({
                    version: 2,
                    updatedAt: "2026-12-22T10:01:00Z",
                  })
                : connection(),
            }),
          );
        },
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.patch(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        async ({ request }) => {
          updatedBody = await request.json();
          conflicted = true;
          return HttpResponse.json(
            {
              statusCode: 409,
              message: "The GitHub connection has changed",
              errorCode: "github_connection_conflict",
            },
            { status: 409 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    const channelSelect = await screen.findByLabelText("Канал уведомлений");
    await user.click(channelSelect);
    await user.click(await screen.findByRole("option", { name: "Релизы" }));
    const mergedSelect = await screen.findByLabelText("PR влит");
    await waitFor(() => expect(mergedSelect).toBeEnabled());
    await user.click(mergedSelect);
    await user.click(await screen.findByRole("option", { name: "Не менять" }));
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    await waitFor(() => {
      expect(updatedBody).toEqual({
        expectedConnectionId: connectionId,
        expectedVersion: 1,
        channelId: channelB,
        autoTransitions: { mergedStatusId: null },
      });
    });
    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(connectionConflictMessage);
    });
    await waitFor(() => {
      expect(settingsRequests).toBeGreaterThanOrEqual(2);
      expect(screen.getByLabelText("Канал уведомлений")).toHaveTextContent(
        "Обсуждения",
      );
      expect(screen.getByLabelText("PR влит")).toHaveTextContent("Готово");
    });
  });

  it("показывает конфликт отключения и перезагружает заменённое подключение", async () => {
    let replaced = false;
    let deleteParams: URLSearchParams | undefined;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          HttpResponse.json(
            settings({
              connection: replaced
                ? connection({
                    id: replacementConnectionId,
                    repository: repositoryB,
                    channelId: channelB,
                  })
                : connection(),
            }),
          ),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.delete(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        ({ request }) => {
          deleteParams = new URL(request.url).searchParams;
          replaced = true;
          return HttpResponse.json(
            {
              statusCode: 409,
              message: "The GitHub connection has changed",
              errorCode: "github_connection_conflict",
            },
            { status: 409 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    await screen.findByRole("heading", {
      name: GITHUB_SETTINGS_TEXTS.connectionTitle,
    });
    await user.click(
      screen.getByRole("button", { name: "Отключить репозиторий" }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: GITHUB_SETTINGS_TEXTS.disconnectConfirmLabel,
      }),
    );

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(connectionConflictMessage);
    });
    expect(deleteParams?.get("expectedConnectionId")).toBe(connectionId);
    expect(deleteParams?.get("expectedVersion")).toBe("1");
    expect(await screen.findByText("octo/second")).toBeInTheDocument();
    expect(
      screen.queryByText(GITHUB_SETTINGS_TEXTS.disconnectConfirmTitle),
    ).toBeNull();

    await user.click(
      screen.getByRole("button", { name: "Отключить репозиторий" }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: GITHUB_SETTINGS_TEXTS.disconnectConfirmLabel,
      }),
    );
    await waitFor(() => {
      expect(deleteParams?.get("expectedConnectionId")).toBe(
        replacementConnectionId,
      );
      expect(deleteParams?.get("expectedVersion")).toBe("1");
    });
  });

  it("перезагружает настройки, если репозиторий уже отключён при сохранении", async () => {
    let disconnected = false;
    let settingsRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => {
          settingsRequests += 1;
          return HttpResponse.json(
            settings({ connection: disconnected ? null : connection() }),
          );
        },
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.patch(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        () => {
          disconnected = true;
          return HttpResponse.json(
            {
              statusCode: 404,
              message: "GitHub connection not found",
              errorCode: "github_not_connected",
            },
            { status: 404 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    const channelSelect = await screen.findByLabelText("Канал уведомлений");
    await user.click(channelSelect);
    await user.click(await screen.findByRole("option", { name: "Релизы" }));
    const saveButton = screen.getByRole("button", { name: "Сохранить" });
    await waitFor(() => expect(saveButton).toBeEnabled());
    await user.click(saveButton);

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(connectionNotFoundMessage);
    });
    await waitFor(() => {
      expect(settingsRequests).toBeGreaterThanOrEqual(2);
    });
    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.installTitle),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        name: GITHUB_SETTINGS_TEXTS.connectionTitle,
      }),
    ).toBeNull();
  });

  it("закрывает диалог и перезагружает настройки, если репозиторий уже отключён при отключении", async () => {
    let disconnected = false;
    let settingsRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => {
          settingsRequests += 1;
          return HttpResponse.json(
            settings({ connection: disconnected ? null : connection() }),
          );
        },
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.delete(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        () => {
          disconnected = true;
          return HttpResponse.json(
            {
              statusCode: 404,
              message: "GitHub connection not found",
              errorCode: "github_not_connected",
            },
            { status: 404 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    await screen.findByRole("heading", {
      name: GITHUB_SETTINGS_TEXTS.connectionTitle,
    });
    await user.click(
      screen.getByRole("button", { name: "Отключить репозиторий" }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: GITHUB_SETTINGS_TEXTS.disconnectConfirmLabel,
      }),
    );

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(connectionNotFoundMessage);
    });
    await waitFor(() => {
      expect(settingsRequests).toBeGreaterThanOrEqual(2);
    });
    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.installTitle),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(GITHUB_SETTINGS_TEXTS.disconnectConfirmTitle),
    ).toBeNull();
  });

  it("сохраняет ID установки в returnTo ссылки подключения GitHub-аккаунта", async () => {
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          HttpResponse.json(
            settings({
              viewer: {
                githubLogin: null,
                githubLinked: false,
                hasPassword: true,
              },
            }),
          ),
      ),
      http.get(installationsPath(), () => HttpResponse.json(installations)),
    );

    renderProject({ installationId: " 999666333 " });
    const link = await screen.findByRole("link", {
      name: /Подключить GitHub/,
    });
    const href = new URL(link.getAttribute("href") ?? "");
    expect(href.searchParams.get("returnTo")).toBe(
      `/${workspaceId}/projects/${projectId}/github?installationId=999666333`,
    );
  });

  it("блокирует селекты во время сохранения и применяет обновлённые настройки", async () => {
    let saved = false;
    let markPatchStarted!: () => void;
    const patchStarted = new Promise<void>((resolve) => {
      markPatchStarted = resolve;
    });
    let releasePatch!: () => void;
    const patchGate = new Promise<void>((resolve) => {
      releasePatch = resolve;
    });
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          HttpResponse.json(
            settings({
              connection: connection(
                saved
                  ? {
                      channelId: channelB,
                      updatedAt: "2026-12-22T10:01:00Z",
                    }
                  : {},
              ),
            }),
          ),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.patch(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        async () => {
          markPatchStarted();
          await patchGate;
          saved = true;
          return HttpResponse.json(
            connection({
              channelId: channelB,
              updatedAt: "2026-12-22T10:01:00Z",
            }),
          );
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    const channelSelect = await screen.findByLabelText("Канал уведомлений");
    await user.click(channelSelect);
    await user.click(await screen.findByRole("option", { name: "Релизы" }));
    const mergedSelect = await screen.findByLabelText("PR влит");
    await waitFor(() => expect(mergedSelect).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await patchStarted;

    await waitFor(() => expect(channelSelect).toBeDisabled());
    expect(mergedSelect).toBeDisabled();
    await user.click(mergedSelect);
    expect(
      screen.queryByRole("option", { name: "Не менять" }),
    ).not.toBeInTheDocument();

    releasePatch();
    await waitFor(() => {
      expect(screen.getByLabelText("Канал уведомлений")).toBeEnabled();
    });
    expect(screen.getByLabelText("Канал уведомлений")).toHaveTextContent(
      "Релизы",
    );
    expect(screen.getByLabelText("PR влит")).toBeEnabled();
  });

  it("сохраняет несохранённый выбор канала при ошибке фонового обновления настроек", async () => {
    let failSettings = false;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          failSettings
            ? HttpResponse.json(
                { statusCode: 500, message: "Internal server error" },
                { status: 500 },
              )
            : HttpResponse.json(settings({ connection: connection() })),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = userEvent.setup();
    renderProject({ queryClient });

    const channelSelect = await screen.findByLabelText("Канал уведомлений");
    await user.click(channelSelect);
    await user.click(await screen.findByRole("option", { name: "Релизы" }));
    expect(channelSelect).toHaveTextContent("Релизы");

    failSettings = true;
    await queryClient.refetchQueries({
      queryKey: getGithubControllerFindSettingsQueryKey(workspaceId, projectId),
    });

    expect(
      await screen.findByText(
        new RegExp(`^${GITHUB_SETTINGS_TEXTS.settingsError}:`),
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Канал уведомлений")).toHaveTextContent(
      "Релизы",
    );
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled();
  });

  it("показывает ошибки загрузки репозиториев и каналов с возможностью повторить", async () => {
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () => HttpResponse.json(installations)),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json({ message: "error" }, { status: 503 }),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json({ message: "error" }, { status: 503 }),
      ),
    );

    renderProject();

    expect(
      await screen.findByText(/Не удалось загрузить репозитории/),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Не удалось загрузить каналы проекта/),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Повторить" }).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.queryByRole("link", { name: "Подключить GitHub заново" }),
    ).toBeNull();
  });

  it("предлагает заново подключить GitHub при отзыве доступа к установкам", async () => {
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () =>
        HttpResponse.json(
          {
            statusCode: 403,
            message: "Connect a GitHub account to continue",
            errorCode: "github_authorization_required",
          },
          { status: 403 },
        ),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
    );

    renderProject({ installationId: secondInstallationId });

    expect(
      await screen.findByText(/Подключите GitHub-аккаунт и повторите действие/),
    ).toBeInTheDocument();
    expect(screen.getByText("Подключён аккаунт @octocat")).toBeInTheDocument();
    const reconnect = screen.getByRole("link", {
      name: "Подключить GitHub заново",
    });
    const href = new URL(reconnect.getAttribute("href") ?? "");
    expect(href.pathname).toBe("/api/auth/github/link");
    expect(href.searchParams.get("returnTo")).toBe(
      `/${workspaceId}/projects/${projectId}/github?installationId=${secondInstallationId}`,
    );
    expect(
      screen.queryByRole("button", { name: "Повторить" }),
    ).not.toBeInTheDocument();
  });

  it("предлагает заново подключить GitHub при отзыве доступа к репозиториям", async () => {
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () =>
        HttpResponse.json([
          ...installations,
          {
            id: secondInstallationId,
            accountLogin: "octo-org",
            accountType: "Organization",
          },
        ]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${secondInstallationId}/repositories`,
        () =>
          HttpResponse.json(
            {
              statusCode: 403,
              message: "Connect a GitHub account to continue",
              errorCode: "github_authorization_required",
            },
            { status: 403 },
          ),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
    );

    renderProject({ installationId: secondInstallationId });

    expect(
      await screen.findByText(/Не удалось загрузить репозитории/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Подключите GitHub-аккаунт и повторите действие/),
    ).toBeInTheDocument();
    const reconnect = screen.getByRole("link", {
      name: "Подключить GitHub заново",
    });
    const href = new URL(reconnect.getAttribute("href") ?? "");
    expect(href.pathname).toBe("/api/auth/github/link");
    expect(href.searchParams.get("returnTo")).toBe(
      `/${workspaceId}/projects/${projectId}/github?installationId=${secondInstallationId}`,
    );
  });

  it("показывает несколько установок и загружает репозитории выбранной", async () => {
    let connectedBody: unknown;
    let connected = false;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          HttpResponse.json(
            settings({
              connection: connected
                ? connection({ repository: repositoryB })
                : null,
            }),
          ),
      ),
      http.get(installationsPath(), () =>
        HttpResponse.json([
          {
            id: installationId,
            accountLogin: "octocat",
            accountType: "User",
          },
          {
            id: secondInstallationId,
            accountLogin: "octo-org",
            accountType: "Organization",
          },
        ]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${secondInstallationId}/repositories`,
        () => HttpResponse.json([repositoryB]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        async ({ request }) => {
          connectedBody = await request.json();
          connected = true;
          return HttpResponse.json(
            connection({
              repository: repositoryB,
              channelId: channelB,
            }),
            { status: 201 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    const installationSelect = await screen.findByLabelText("Установка GitHub");
    expect(installationSelect).toHaveTextContent("octocat · User");
    await screen.findByLabelText("Репозиторий");
    await user.click(installationSelect);
    await user.click(
      await screen.findByRole("option", { name: /octo-org · Organization/ }),
    );
    expect(installationSelect).toHaveTextContent("octo-org · Organization");
    const repositorySelect = await screen.findByLabelText("Репозиторий");
    await user.click(repositorySelect);
    expect(
      await screen.findByRole("option", { name: /octo\/second/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /octo\/messenger/ }),
    ).toBeNull();
    await user.click(screen.getByRole("option", { name: /octo\/second/ }));
    await user.click(screen.getByLabelText("Канал уведомлений"));
    await user.click(await screen.findByRole("option", { name: "Релизы" }));
    await user.click(
      screen.getByRole("button", { name: "Подключить репозиторий" }),
    );

    await waitFor(() => {
      expect(connectedBody).toEqual({
        installationId: secondInstallationId,
        repositoryId: repositoryB.id,
        channelId: channelB,
      });
    });
  });

  it("показывает пустой список установок и обновляет его", async () => {
    let installationRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () => {
        installationRequests += 1;
        return HttpResponse.json(
          installationRequests === 1 ? [] : installations,
        );
      }),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
    );

    const user = userEvent.setup();
    renderProject();

    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.installationsEmpty),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Установка GitHub")).toBeNull();
    await user.click(
      screen.getByRole("button", {
        name: GITHUB_SETTINGS_TEXTS.refreshInstallationsLabel,
      }),
    );
    expect(await screen.findByLabelText("Установка GitHub")).toHaveTextContent(
      "octocat · User",
    );
    expect(await screen.findByLabelText("Репозиторий")).toBeInTheDocument();
    expect(installationRequests).toBe(2);
  });

  it("предвыбирает установку из Setup URL и загружает её репозитории", async () => {
    const requestedRepositories: string[] = [];
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () =>
        HttpResponse.json([
          ...installations,
          {
            id: secondInstallationId,
            accountLogin: "octo-org",
            accountType: "Organization",
          },
        ]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/:installationId/repositories`,
        ({ request }) => {
          requestedRepositories.push(request.url);
          return HttpResponse.json(
            request.url.includes(secondInstallationId)
              ? [repositoryB]
              : [repository],
          );
        },
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
    );

    const user = userEvent.setup();
    renderProject({ installationId: secondInstallationId });

    expect(await screen.findByLabelText("Установка GitHub")).toHaveTextContent(
      "octo-org · Organization",
    );
    const repositorySelect = await screen.findByLabelText("Репозиторий");
    await user.click(repositorySelect);
    expect(
      await screen.findByRole("option", { name: /octo\/second/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /octo\/messenger/ }),
    ).toBeNull();
    expect(requestedRepositories.length).toBeGreaterThan(0);
    expect(
      requestedRepositories.every((url) => url.includes(secondInstallationId)),
    ).toBe(true);
  });

  it("возвращается к первой установке, если ID из Setup URL недоступен", async () => {
    const params = new URLSearchParams({
      per_page: "100",
      page: "1",
    });
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () => HttpResponse.json(installations)),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/:installationId/repositories`,
        ({ request }) =>
          HttpResponse.json(
            request.url.includes(installationId) ? [repository] : [],
          ),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
    );
    expect(params.get("page")).toBe("1");

    const user = userEvent.setup();
    renderProject({ installationId: "999999999" });

    expect(await screen.findByLabelText("Установка GitHub")).toHaveTextContent(
      "octocat · User",
    );
    const repositorySelect = await screen.findByLabelText("Репозиторий");
    await user.click(repositorySelect);
    expect(
      await screen.findByRole("option", { name: /octo\/messenger/ }),
    ).toBeInTheDocument();
  });

  it("показывает ошибку списка установок и повторяет загрузку", async () => {
    let installationRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () => {
        installationRequests += 1;
        return installationRequests === 1
          ? HttpResponse.json(
              { errorCode: "github_unavailable", message: "error" },
              { status: 503 },
            )
          : HttpResponse.json(installations);
      }),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
    );

    const user = userEvent.setup();
    renderProject();

    expect(
      await screen.findByText(/Не удалось загрузить установки GitHub/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByLabelText("Установка GitHub")).toHaveTextContent(
      "octocat · User",
    );
    expect(installationRequests).toBe(2);
  });

  it("сохраняет установку при ошибке обновления списка", async () => {
    let installationRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () => {
        installationRequests += 1;
        return installationRequests === 1
          ? HttpResponse.json(installations)
          : HttpResponse.json(
              { errorCode: "github_unavailable", message: "error" },
              { status: 503 },
            );
      }),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
    );

    const user = userEvent.setup();
    renderProject();

    const installationSelect = await screen.findByLabelText("Установка GitHub");
    const repositorySelect = await screen.findByLabelText("Репозиторий");
    await user.click(
      screen.getByRole("button", {
        name: GITHUB_SETTINGS_TEXTS.refreshInstallationsLabel,
      }),
    );

    expect(
      await screen.findByText(/Не удалось загрузить установки GitHub/),
    ).toBeInTheDocument();
    expect(installationSelect).toHaveTextContent("octocat · User");
    expect(repositorySelect).toBeInTheDocument();
  });

  it("сбрасывает репозиторий при смене установки после обновления списка", async () => {
    let installationRequests = 0;
    let repositoryRequests = 0;
    let connectedBody: unknown;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () => {
        installationRequests += 1;
        return HttpResponse.json(
          installationRequests === 1
            ? [
                ...installations,
                {
                  id: secondInstallationId,
                  accountLogin: "octo-org",
                  accountType: "Organization",
                },
              ]
            : [
                {
                  id: secondInstallationId,
                  accountLogin: "octo-org",
                  accountType: "Organization",
                },
              ],
        );
      }),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/:installationId/repositories`,
        ({ request }) => {
          repositoryRequests += 1;
          return HttpResponse.json(
            request.url.includes(secondInstallationId)
              ? [repositoryB]
              : [repository],
          );
        },
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        async ({ request }) => {
          connectedBody = await request.json();
          return HttpResponse.json(connection(), { status: 201 });
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    const installationSelect = await screen.findByLabelText("Установка GitHub");
    await user.click(await screen.findByLabelText("Репозиторий"));
    await user.click(
      await screen.findByRole("option", { name: /octo\/messenger/ }),
    );
    const beforeRepositoryRequests = repositoryRequests;
    await user.click(
      screen.getByRole("button", {
        name: GITHUB_SETTINGS_TEXTS.refreshInstallationsLabel,
      }),
    );

    await waitFor(() =>
      expect(installationSelect).toHaveTextContent("octo-org · Organization"),
    );
    await waitFor(() => {
      expect(repositoryRequests).toBeGreaterThan(beforeRepositoryRequests);
      expect(screen.getByLabelText("Репозиторий")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Репозиторий")).not.toHaveTextContent(
      "octo/messenger",
    );
    await user.click(
      screen.getByRole("button", { name: "Подключить репозиторий" }),
    );

    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.repositoryRequired),
    ).toBeInTheDocument();
    expect(connectedBody).toBeUndefined();
  });

  it("показывает сохранённые настройки после PATCH, даже если обновление настроек упало", async () => {
    let failSettings = false;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          failSettings
            ? HttpResponse.json(
                { statusCode: 500, message: "Internal server error" },
                { status: 500 },
              )
            : HttpResponse.json(settings({ connection: connection() })),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.patch(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        () =>
          HttpResponse.json(
            connection({
              channelId: channelB,
              updatedAt: "2026-12-22T10:01:00Z",
            }),
          ),
      ),
    );

    const user = userEvent.setup();
    renderProject();

    const channelSelect = await screen.findByLabelText("Канал уведомлений");
    await user.click(channelSelect);
    await user.click(await screen.findByRole("option", { name: "Релизы" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled(),
    );

    failSettings = true;
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    expect(
      await screen.findByText(
        new RegExp(`^${GITHUB_SETTINGS_TEXTS.settingsError}:`),
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Сохранить" })).toBeDisabled();
    });
    expect(screen.getByLabelText("Канал уведомлений")).toHaveTextContent(
      "Релизы",
    );
    expect(toastSuccess).toHaveBeenCalledWith("Настройки GitHub сохранены");
  });

  it("показывает подключённый репозиторий после POST, даже если повторный GET настроек упал", async () => {
    let failSettings = false;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          failSettings
            ? HttpResponse.json(
                { statusCode: 500, message: "Internal server error" },
                { status: 500 },
              )
            : HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () => HttpResponse.json(installations)),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        () => {
          failSettings = true;
          return HttpResponse.json(connection(), { status: 201 });
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    await user.click(await screen.findByLabelText("Репозиторий"));
    await user.click(
      await screen.findByRole("option", { name: /octo\/messenger/ }),
    );
    await user.click(screen.getByLabelText("Канал уведомлений"));
    await user.click(await screen.findByRole("option", { name: "Обсуждения" }));
    await user.click(
      screen.getByRole("button", { name: "Подключить репозиторий" }),
    );

    expect(
      await screen.findByRole("heading", {
        name: GITHUB_SETTINGS_TEXTS.connectionTitle,
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        new RegExp(`^${GITHUB_SETTINGS_TEXTS.settingsError}:`),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("octo/messenger")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Подключить репозиторий" }),
    ).toBeNull();
    expect(toastSuccess).toHaveBeenCalledWith("Репозиторий подключён");
  });

  it("возвращает форму подключения после DELETE, даже если повторный GET настроек упал", async () => {
    let failSettings = false;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          failSettings
            ? HttpResponse.json(
                { statusCode: 500, message: "Internal server error" },
                { status: 500 },
              )
            : HttpResponse.json(settings({ connection: connection() })),
      ),
      http.get(installationsPath(), () => HttpResponse.json(installations)),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/statuses`,
        () => HttpResponse.json(statuses),
      ),
      http.delete(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        () => {
          failSettings = true;
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    await screen.findByRole("heading", {
      name: GITHUB_SETTINGS_TEXTS.connectionTitle,
    });
    await user.click(
      screen.getByRole("button", { name: "Отключить репозиторий" }),
    );
    await user.click(screen.getByRole("button", { name: "Отключить" }));

    expect(
      await screen.findByRole("heading", {
        name: GITHUB_SETTINGS_TEXTS.connectTitle,
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        new RegExp(`^${GITHUB_SETTINGS_TEXTS.settingsError}:`),
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        name: GITHUB_SETTINGS_TEXTS.connectionTitle,
      }),
    ).toBeNull();
    expect(toastSuccess).toHaveBeenCalledWith("Репозиторий отключён");
  });

  it("показывает восстановление доступа при ошибке подключения репозитория", async () => {
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () => HttpResponse.json(installations)),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        () =>
          HttpResponse.json(
            {
              statusCode: 403,
              message: "Connect a GitHub account to continue",
              errorCode: "github_authorization_required",
            },
            { status: 403 },
          ),
      ),
    );

    const user = userEvent.setup();
    renderProject();

    await user.click(await screen.findByLabelText("Репозиторий"));
    await user.click(
      await screen.findByRole("option", { name: /octo\/messenger/ }),
    );
    await user.click(screen.getByLabelText("Канал уведомлений"));
    await user.click(await screen.findByRole("option", { name: "Обсуждения" }));
    const connectButton = screen.getByRole("button", {
      name: "Подключить репозиторий",
    });
    await user.click(connectButton);

    expect(
      await screen.findByText(/Подключите GitHub-аккаунт и повторите действие/),
    ).toBeInTheDocument();
    const reconnect = screen.getByRole("link", {
      name: "Подключить GitHub заново",
    });
    const href = new URL(reconnect.getAttribute("href") ?? "");
    expect(href.pathname).toBe("/api/auth/github/link");
    expect(href.searchParams.get("returnTo")).toBe(
      `/${workspaceId}/projects/${projectId}/github?installationId=${installationId}`,
    );
    expect(connectButton).toBeDisabled();
  });

  it("блокирует подключение при ошибке доступа во время обновления списка установок", async () => {
    let refreshFailed = false;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(installationsPath(), () =>
        refreshFailed
          ? HttpResponse.json(
              {
                statusCode: 403,
                message: "Connect a GitHub account to continue",
                errorCode: "github_authorization_required",
              },
              { status: 403 },
            )
          : HttpResponse.json(installations),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json([repository]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
    );

    const user = userEvent.setup();
    renderProject();

    const installationSelect = await screen.findByLabelText("Установка GitHub");
    const repositorySelect = await screen.findByLabelText("Репозиторий");
    refreshFailed = true;
    await user.click(
      screen.getByRole("button", {
        name: GITHUB_SETTINGS_TEXTS.refreshInstallationsLabel,
      }),
    );

    expect(
      await screen.findByText(/Подключите GitHub-аккаунт и повторите действие/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Подключить GitHub заново" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Подключить репозиторий" }),
    ).toBeDisabled();
    expect(installationSelect).toHaveTextContent("octocat · User");
    expect(repositorySelect).toBeInTheDocument();
  });
});
