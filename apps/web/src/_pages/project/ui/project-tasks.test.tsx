import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";
import { ProjectPage } from "./project-page";

const { toastError, toastSuccess } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000101";
const projectId = "6f1c1c3e-0000-4000-8000-000000000102";
const taskId = "6f1c1c3e-0000-4000-8000-000000000103";
const prId = "6f1c1c3e-0000-4000-8000-000000000104";
const newPrId = "6f1c1c3e-0000-4000-8000-000000000105";

const project = {
  id: projectId,
  key: "GIT",
  name: "GitHub проект",
  description: "",
  role: "project_admin" as const,
};

const repository = {
  id: "987654321",
  fullName: "octo/messenger",
  isPrivate: true,
  defaultBranch: "main",
  htmlUrl: "https://github.com/octo/messenger",
};

const boardTask = {
  id: taskId,
  key: "GIT-7",
  number: 7,
  projectId,
  title: "Задача с PR",
  status: { id: "status-1", name: "В работе" },
  priority: "high" as const,
  dueDate: null,
  position: "1024",
  assignee: { id: "user-2", name: "Пётр" },
  author: { id: "user-1", name: "Анна" },
  source: null,
  blockedReason: null,
  archivedAt: null,
  createdAt: "2026-12-22T10:00:00Z",
  updatedAt: "2026-12-22T10:00:00Z",
};

const taskDetails = {
  ...boardTask,
  description: "Описание задачи для проверки карточки.",
  checklist: [],
};

function pullRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: prId,
    repository,
    number: 55,
    title: "Уже привязанный PR",
    url: "https://github.com/octo/messenger/pull/55",
    author: { login: "octocat", avatarUrl: null },
    state: "open",
    isDraft: false,
    checks: {
      state: "success",
      total: 2,
      passed: 2,
      failed: 0,
      pending: 0,
      updatedAt: "2026-12-22T10:00:00Z",
    },
    createdAt: "2026-12-22T10:00:00Z",
    updatedAt: "2026-12-22T10:00:00Z",
    mergedAt: null,
    closedAt: null,
    ...overrides,
  };
}

function projectHandlers() {
  return [
    http.get(
      `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`,
      () => HttpResponse.json(project),
    ),
    http.get(
      `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/board`,
      () =>
        HttpResponse.json([
          {
            id: "status-1",
            name: "В работе",
            position: "1024",
            tasks: [boardTask],
          },
        ]),
    ),
    http.get(
      `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}`,
      () => HttpResponse.json(taskDetails),
    ),
  ];
}

function renderProject() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectPage
        workspaceId={workspaceId}
        projectId={projectId}
        initialTab="tasks"
      />
    </QueryClientProvider>,
  );
}

describe("ProjectPage task card and pull requests", () => {
  beforeEach(() => {
    toastSuccess.mockClear();
    toastError.mockClear();
  });

  it("открывает задачу из доски, привязывает и отвязывает PR", async () => {
    let pullRequests = [pullRequest()];
    let linkedBody: unknown;
    let unlinkedId: string | null = null;
    server.use(
      ...projectHandlers(),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/pull-requests`,
        () => HttpResponse.json({ access: "granted", pullRequests }),
      ),
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/pull-requests`,
        async ({ request }) => {
          linkedBody = await request.json();
          const created = pullRequest({
            id: newPrId,
            number: 56,
            title: "Новый PR",
            url: "https://github.com/octo/messenger/pull/56",
          });
          pullRequests = [...pullRequests, created];
          return HttpResponse.json(created, { status: 201 });
        },
      ),
      http.delete(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/pull-requests/:pullRequestId`,
        ({ params }) => {
          unlinkedId = String(params.pullRequestId);
          pullRequests = pullRequests.filter((pr) => pr.id !== unlinkedId);
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    expect(
      await screen.findByRole("heading", { name: "Доска задач" }),
    ).toBeInTheDocument();
    await user.click(
      await screen.findByRole("button", { name: "GIT-7: Задача с PR" }),
    );
    expect(
      await screen.findByRole("region", { name: "Карточка задачи" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Задача с PR" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Описание задачи для проверки карточки."),
    ).toBeInTheDocument();

    const prSection = await screen.findByRole("heading", {
      name: "Pull requests",
    });
    const card = prSection.closest("[data-slot=card]") as HTMLElement;
    expect(
      await within(card).findByText(/#55 Уже привязанный PR/),
    ).toBeInTheDocument();
    expect(
      within(card).getByText("Проверки пройдены (2/2)"),
    ).toBeInTheDocument();

    const urlInput = within(card).getByLabelText("Ссылка на PR");
    await user.click(
      within(card).getByRole("button", { name: "Привязать PR" }),
    );
    expect(
      await within(card).findByText(
        "Введите ссылку на PR подключённого репозитория",
      ),
    ).toBeInTheDocument();
    expect(linkedBody).toBeUndefined();

    await user.type(urlInput, "https://github.com/octo/messenger/pull/56");
    await user.click(
      within(card).getByRole("button", { name: "Привязать PR" }),
    );
    await waitFor(() => {
      expect(linkedBody).toEqual({
        url: "https://github.com/octo/messenger/pull/56",
      });
    });
    expect(await within(card).findByText(/#56 Новый PR/)).toBeInTheDocument();
    expect(toastSuccess).toHaveBeenCalledWith("PR привязан");

    const unlinkButtons = within(card).getAllByRole("button", {
      name: /Отвязать/,
    });
    await user.click(unlinkButtons[0]!);
    await waitFor(() => {
      expect(unlinkedId).toBe(prId);
    });
    await waitFor(() => {
      expect(within(card).queryByText(/#55 Уже привязанный PR/)).toBeNull();
    });
    expect(within(card).getByText(/#56 Новый PR/)).toBeInTheDocument();
    expect(toastSuccess).toHaveBeenCalledWith("PR отвязан");
  });

  it("объясняет отсутствие доступа к приватным PR и не показывает форму привязки", async () => {
    server.use(
      ...projectHandlers(),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/pull-requests`,
        () =>
          HttpResponse.json({
            access: "github_not_linked",
            pullRequests: [],
          }),
      ),
    );

    const user = userEvent.setup();
    renderProject();
    await user.click(
      await screen.findByRole("button", { name: "GIT-7: Задача с PR" }),
    );

    expect(
      await screen.findByText(
        "Подключите GitHub-аккаунт, чтобы видеть приватные PR и привязывать их.",
      ),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Подключить GitHub/ });
    const href = new URL(link.getAttribute("href") ?? "");
    expect(href.pathname).toBe("/api/auth/github/link");
    expect(href.searchParams.get("returnTo")).toBe(
      `/${workspaceId}/projects/${projectId}?tab=tasks`,
    );
    expect(screen.queryByLabelText("Ссылка на PR")).toBeNull();
  });

  it("показывает ошибку доски и повторяет загрузку", async () => {
    let boardRequests = 0;
    server.use(...projectHandlers());
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/board`,
        () => {
          boardRequests += 1;
          return boardRequests === 1
            ? HttpResponse.json({ message: "error" }, { status: 503 })
            : HttpResponse.json([
                {
                  id: "status-1",
                  name: "В работе",
                  position: "1024",
                  tasks: [boardTask],
                },
              ]);
        },
      ),
    );

    const user = userEvent.setup();
    renderProject();

    expect(
      await screen.findByText(/Не удалось загрузить доску задач/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(
      await screen.findByRole("button", { name: "GIT-7: Задача с PR" }),
    ).toBeInTheDocument();
    expect(boardRequests).toBe(2);
  });
  it("в архивной задаче скрывает привязку и отвязку PR", async () => {
    server.use(
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}`,
        () =>
          HttpResponse.json({
            ...taskDetails,
            archivedAt: "2026-12-22T12:00:00Z",
          }),
      ),
      http.get(
        `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/pull-requests`,
        () =>
          HttpResponse.json({
            access: "granted",
            pullRequests: [pullRequest()],
          }),
      ),
      ...projectHandlers(),
    );

    const user = userEvent.setup();
    renderProject();
    await user.click(
      await screen.findByRole("button", { name: "GIT-7: Задача с PR" }),
    );

    expect(
      await screen.findByText(
        "Задача в архиве: восстановите её, чтобы привязывать и отвязывать PR.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Ссылка на PR")).toBeNull();
    expect(screen.queryByRole("button", { name: /Отвязать/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Привязать PR" })).toBeNull();
  });
});
