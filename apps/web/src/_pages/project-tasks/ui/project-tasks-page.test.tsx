import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import {
  type TaskCard,
  type User,
  getProjectsControllerFindOneUrl,
  getTasksControllerFindAllUrl,
  getWorkspacesControllerFindMineUrl,
  sessionQueryKey,
} from "@/shared/api";
import { API_URL, ROUTES } from "@/shared/config";

import {
  COLUMN_ASSIGNEE,
  COLUMN_DUE_DATE,
  COLUMN_STATUS,
  COLUMN_TASK,
  CREATE_TASK_LABEL,
  EMPTY_TASKS_TEXT,
  NON_MEMBER_TEXT,
  PAGE_TITLE,
  RETRY_LABEL,
  TASKS_LOADER_LABEL,
  TASKS_LOAD_ERROR_TEXT,
} from "../config/project-tasks";
import { ProjectTasksPage } from "./project-tasks-page";

const { push, back, search } = vi.hoisted(() => ({
  search: new URLSearchParams(),
  push: vi.fn(),
  back: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back, replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => search,
}));

const workspaceId = "6f1c1c3e-1111-4111-8111-111111111111";
const projectId = "6f1c1c3e-2222-4222-8222-222222222222";
const statusTodoId = "6f1c1c3e-3333-4333-8333-333333333333";
const statusDoneId = "6f1c1c3e-4444-4444-8444-444444444444";
const currentUserId = "6f1c1c3e-5555-4555-8555-555555555555";
const memberUserId = "6f1c1c3e-6666-4666-8666-666666666666";
const taskOneId = "6f1c1c3e-7777-4777-8777-777777777777";
const taskTwoId = "6f1c1c3e-8888-4888-8888-888888888888";

type ProjectRoleOption = "project_admin" | "developer" | null;

const CURRENT_USER: User = {
  id: currentUserId,
  name: "Тест Автор",
  email: "author@example.test",
};

const taskOne: TaskCard = {
  id: taskOneId,
  key: "TST-1",
  number: 1,
  projectId,
  title: "Первая задача проекта",
  status: { id: statusTodoId, name: "Нужно сделать" },
  priority: "medium",
  dueDate: "2026-11-19",
  position: "a0",
  assignee: { id: memberUserId, name: "Пётр Тестовый" },
  author: { id: currentUserId, name: "Тест Автор" },
  source: null,
  blockedReason: null,
  archivedAt: null,
  createdAt: "2026-11-17T10:00:00.000Z",
  updatedAt: "2026-11-17T10:00:00.000Z",
};

const taskTwo: TaskCard = {
  id: taskTwoId,
  key: "TST-2",
  number: 2,
  projectId,
  title: "Вторая задача проекта",
  status: { id: statusDoneId, name: "Готово" },
  priority: "medium",
  dueDate: null,
  position: "a0",
  assignee: null,
  author: { id: currentUserId, name: "Тест Автор" },
  source: null,
  blockedReason: null,
  archivedAt: null,
  createdAt: "2026-11-17T10:00:00.000Z",
  updatedAt: "2026-11-17T10:00:00.000Z",
};

let tasksCountValue = 0;
let failTasks = false;

function mockApi(
  options: { role?: ProjectRoleOption; tasks?: TaskCard[] } = {},
) {
  const role = options.role !== undefined ? options.role : "project_admin";
  const tasks = options.tasks ?? [taskOne, taskTwo];
  tasksCountValue = 0;

  server.use(
    http.get(`${API_URL}/api/auth/me`, () => HttpResponse.json(CURRENT_USER)),
    http.get(`${API_URL}${getWorkspacesControllerFindMineUrl()}`, () =>
      HttpResponse.json([
        { id: workspaceId, name: "Тестовое пространство", role: "owner" },
      ]),
    ),
    http.get(
      `${API_URL}${getProjectsControllerFindOneUrl(workspaceId, projectId)}`,
      () =>
        HttpResponse.json({
          id: projectId,
          key: "TST",
          name: "Тестовый проект",
          description: "",
          role,
        }),
    ),
    http.get(
      `${API_URL}${getTasksControllerFindAllUrl(workspaceId, projectId)}`,
      () => {
        tasksCountValue += 1;
        if (failTasks) {
          return HttpResponse.json(
            {
              statusCode: 500,
              message: "boom",
              error: "Internal Server Error",
            },
            { status: 500 },
          );
        }
        return HttpResponse.json(tasks);
      },
    ),
  );

  return { tasksCount: () => tasksCountValue };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClient.setQueryData(sessionQueryKey, CURRENT_USER);

  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectTasksPage workspaceId={workspaceId} projectId={projectId} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  search.delete("created");
  vi.clearAllMocks();
  tasksCountValue = 0;
  failTasks = false;
});

describe("ProjectTasksPage", () => {
  it("выделяет и прокручивает к созданной задаче после загрузки", async () => {
    mockApi();
    search.set("created", taskTwoId);
    const scroll = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      renderPage();
      const row = (await screen.findByText(taskTwo.title)).closest("tr");
      expect(row).toHaveAttribute("aria-current", "true");
      expect(scroll.mock.contexts).toEqual([row]);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("рендерит шапку, крошки, кнопку Создать задачу и 4 колонки таблицы", async () => {
    mockApi();
    renderPage();

    await screen.findByRole("heading", { level: 1, name: PAGE_TITLE });
    await screen.findByRole("link", { name: "Тестовый проект" });
    await screen.findByRole("columnheader", { name: COLUMN_TASK });

    const breadcrumbs = screen.getByRole("navigation", {
      name: "Хлебные крошки",
    });
    expect(
      within(breadcrumbs).getByText("Тестовое пространство"),
    ).toBeInTheDocument();
    expect(
      within(breadcrumbs).getByRole("link", { name: "Тестовый проект" }),
    ).toHaveAttribute("href", ROUTES.workspaceProject(workspaceId, projectId));

    expect(
      screen.getByRole("link", { name: CREATE_TASK_LABEL }),
    ).toHaveAttribute(
      "href",
      ROUTES.workspaceProjectNewTask(workspaceId, projectId),
    );

    expect(
      screen.getByRole("columnheader", { name: COLUMN_TASK }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: COLUMN_ASSIGNEE }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: COLUMN_STATUS }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: COLUMN_DUE_DATE }),
    ).toBeInTheDocument();
  });

  it("показывает строки задач с ключом, названием, исполнителем, текстовым статусом и сроком", async () => {
    mockApi();
    renderPage();

    await screen.findByText("TST-1");

    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(3);

    const firstCells = within(rows[1]).getAllByRole("cell");
    expect(firstCells[0]).toHaveTextContent("TST-1");
    expect(firstCells[0]).toHaveTextContent("Первая задача проекта");
    expect(firstCells[1]).toHaveTextContent("Пётр Тестовый");
    expect(firstCells[2]).toHaveTextContent("Нужно сделать");
    expect(firstCells[3]).toHaveTextContent("19 нояб.");

    const secondCells = within(rows[2]).getAllByRole("cell");
    expect(secondCells[1].textContent?.trim()).toBe("—");
    expect(secondCells[2]).toHaveTextContent("Готово");
    expect(secondCells[3]).toHaveTextContent("—");
  });

  it("во время загрузки задач показывает Loader с доступным именем", async () => {
    mockApi();
    server.use(
      http.get(
        `${API_URL}${getTasksControllerFindAllUrl(workspaceId, projectId)}`,
        async () => {
          await delay(300);
          return HttpResponse.json([]);
        },
      ),
    );
    renderPage();

    expect(
      await screen.findByRole("status", { name: TASKS_LOADER_LABEL }),
    ).toBeInTheDocument();
  });

  it("при пустом списке показывает пустое состояние и ссылку на создание", async () => {
    mockApi({ tasks: [] });
    renderPage();

    const emptyText = await screen.findByText(EMPTY_TASKS_TEXT);
    const emptyContainer = emptyText.closest(".bg-card");
    if (!(emptyContainer instanceof HTMLElement)) {
      throw new Error("Empty state container not found");
    }
    const emptyLink = within(emptyContainer).getByRole("link", {
      name: CREATE_TASK_LABEL,
    });
    expect(emptyLink).toHaveAttribute(
      "href",
      ROUTES.workspaceProjectNewTask(workspaceId, projectId),
    );
    expect(
      screen.getAllByRole("link", { name: CREATE_TASK_LABEL }),
    ).toHaveLength(2);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("при ошибке задач показывает ошибку и Повторить, после повтора показывает задачи", async () => {
    mockApi();
    failTasks = true;
    renderPage();

    await screen.findByText(TASKS_LOAD_ERROR_TEXT);
    expect(
      screen.getByRole("button", { name: RETRY_LABEL }),
    ).toBeInTheDocument();

    failTasks = false;
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: RETRY_LABEL }));

    await screen.findByText("TST-1");
  });

  it("не-участнику показывает пояснение и не запрашивает задачи", async () => {
    const { tasksCount } = mockApi({ role: null });
    renderPage();

    await screen.findByText(NON_MEMBER_TEXT);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => expect(tasksCount()).toBe(0));

    expect(screen.queryByRole("link", { name: CREATE_TASK_LABEL })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("при ошибке проекта 403/404 показывает пояснение и Повторить, задачи не запрашиваются", async () => {
    const { tasksCount } = mockApi();
    server.use(
      http.get(
        `${API_URL}${getProjectsControllerFindOneUrl(workspaceId, projectId)}`,
        () =>
          HttpResponse.json(
            { statusCode: 403, message: "Forbidden", error: "Forbidden" },
            { status: 403 },
          ),
      ),
    );
    renderPage();

    await screen.findByText("Проект не найден или вы не состоите в нём.");
    expect(
      screen.getByRole("button", { name: RETRY_LABEL }),
    ).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => expect(tasksCount()).toBe(0));
  });

  it("участник с ролью developer видит список задач и кнопку Создать задачу", async () => {
    mockApi({ role: "developer" });
    renderPage();

    await screen.findByText("TST-1");
    expect(
      screen.getByRole("link", { name: CREATE_TASK_LABEL }),
    ).toBeInTheDocument();
  });
});
