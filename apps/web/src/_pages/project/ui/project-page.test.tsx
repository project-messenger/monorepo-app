import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";
import { GITHUB_SETTINGS_TEXTS } from "../model/github-settings";
import { ProjectPage } from "./project-page";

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

function connection(overrides: Record<string, unknown> = {}) {
  return {
    repository,
    channelId: channelA,
    autoTransitions: {
      openedStatusId: statusReview,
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
    viewer: { githubLogin: "octocat" },
    connection: null,
    ...overrides,
  };
}

function renderProject(
  options: { installationId?: string; initialTab?: string | null } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const initialTab =
    options.initialTab === null ? undefined : (options.initialTab ?? "github");
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectPage
        workspaceId={workspaceId}
        projectId={projectId}
        initialInstallationId={options.installationId}
        initialTab={initialTab}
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
      await screen.findByRole("heading", { level: 1, name: "GitHub проект" }),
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
              viewer: { githubLogin: null },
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

  it("строит ссылку подключения GitHub-аккаунта с возвратом на вкладку GitHub", async () => {
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings({ viewer: { githubLogin: null } })),
      ),
    );

    renderProject();
    const link = await screen.findByRole("link", {
      name: /Подключить GitHub/,
    });
    const href = new URL(link.getAttribute("href") ?? "");
    expect(href.pathname).toBe("/api/auth/github/link");
    expect(href.searchParams.get("returnTo")).toBe(
      `/${workspaceId}/projects/${projectId}?tab=github`,
    );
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
        async ({ request }) => {
          createdBody = await request.json();
          connected = true;
          return HttpResponse.json(connection(), { status: 201 });
        },
      ),
    );

    const user = userEvent.setup();
    renderProject({ installationId });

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
    let updatedBody: unknown;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () =>
          HttpResponse.json(
            settings({ connection: disconnected ? null : connection() }),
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
        async ({ request }) => {
          updatedBody = await request.json();
          return HttpResponse.json(
            connection({
              channelId: channelB,
              updatedAt: "2026-12-22T10:01:00Z",
            }),
          );
        },
      ),
      http.delete(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        () => {
          disconnected = true;
          return new HttpResponse(null, { status: 204 });
        },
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
        channelId: channelB,
        autoTransitions: {
          openedStatusId: statusReview,
          mergedStatusId: null,
          closedStatusId: null,
        },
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
    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.installTitle),
    ).toBeInTheDocument();
    expect(toastSuccess).toHaveBeenCalledWith("Репозиторий отключён");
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
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/installations/${installationId}/repositories`,
        () => HttpResponse.json({ message: "error" }, { status: 503 }),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json({ message: "error" }, { status: 503 }),
      ),
    );

    renderProject({ installationId });

    expect(
      await screen.findByText(/Не удалось загрузить репозитории/),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Не удалось загрузить каналы проекта/),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Повторить" }).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("не отправляет подключение, пока репозитории не загружены для введённой установки", async () => {
    let connectRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json(channels),
      ),
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github/connection`,
        () => {
          connectRequests += 1;
          return HttpResponse.json(connection(), { status: 201 });
        },
      ),
    );

    const user = userEvent.setup();
    renderProject({ installationId });

    const input = await screen.findByLabelText("ID установки");
    await user.clear(input);
    await user.type(input, "999");
    await user.click(
      screen.getByRole("button", { name: "Подключить репозиторий" }),
    );
    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.repositoriesNotLoaded),
    ).toBeInTheDocument();
    expect(connectRequests).toBe(0);

    await user.clear(input);
    await user.type(input, "../repos");
    await user.click(
      screen.getByRole("button", { name: "Показать репозитории" }),
    );
    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.installationIdInvalid),
    ).toBeInTheDocument();
  });
  it("по умолчанию открывает обсуждение и сохраняет выбранную вкладку в URL", async () => {
    let boardRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
        () => HttpResponse.json(project),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels`,
        () => HttpResponse.json([]),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/github`,
        () => HttpResponse.json(settings()),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/board`,
        () => {
          boardRequests += 1;
          return HttpResponse.json([]);
        },
      ),
    );

    const user = userEvent.setup();
    renderProject({ initialTab: null });

    expect(
      await screen.findByRole("heading", { name: "Обсуждение" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(GITHUB_SETTINGS_TEXTS.accountTitle)).toBeNull();
    expect(window.location.search).toBe("");

    await user.click(screen.getByRole("tab", { name: "Задачи" }));
    expect(
      await screen.findByRole("heading", { name: "Доска задач" }),
    ).toBeInTheDocument();
    expect(window.location.search).toBe("?tab=tasks");
    expect(boardRequests).toBeGreaterThan(0);

    await user.click(screen.getByRole("tab", { name: "GitHub" }));
    expect(
      await screen.findByText(GITHUB_SETTINGS_TEXTS.accountTitle),
    ).toBeInTheDocument();
    expect(window.location.search).toBe("?tab=github");
  });
});
