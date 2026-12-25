import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import {
  type ProjectMember,
  type Task,
  type TaskStatus,
  type User,
  getProjectMembersControllerFindAllUrl,
  getProjectsControllerFindOneUrl,
  getTasksControllerCreateUrl,
  getTasksControllerFindAllUrl,
  getTasksControllerFindStatusesUrl,
  getWorkspacesControllerFindMineUrl,
  sessionQueryKey,
} from "@/shared/api";
import { API_URL } from "@/shared/config";

import {
  BREADCRUMBS_ARIA_LABEL,
  CHECKLIST_DRAFT_ARIA_LABEL,
} from "../config/create-task";
import { CreateTaskPage } from "./create-task-page";

const push = vi.fn();
const back = vi.fn();
const replace = vi.fn();
const emptySearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back, replace }),
  usePathname: () => "/",
  useSearchParams: () => emptySearchParams,
}));

const { toastSuccess, toastError } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

const workspaceId = "6f1c1c3e-1111-4111-8111-111111111111";
const projectId = "6f1c1c3e-2222-4222-8222-222222222222";
const statusTodoId = "6f1c1c3e-3333-4333-8333-333333333333";
const statusDoneId = "6f1c1c3e-4444-4444-8444-444444444444";
const currentUserId = "6f1c1c3e-5555-4555-8555-555555555555";
const currentUserName = "Тест Автор";
const memberOneId = "6f1c1c3e-6666-4666-8666-666666666666";
const memberTwoId = "6f1c1c3e-7777-4777-8777-777777777777";
const createdTaskId = "6f1c1c3e-8888-4888-8888-888888888888";

type ProjectRole = "project_admin" | "developer" | null;

const currentUser: User = {
  id: currentUserId,
  email: "test.author@example.com",
  name: currentUserName,
};

const statuses: TaskStatus[] = [
  { id: statusTodoId, name: "Нужно сделать" },
  { id: statusDoneId, name: "Готово" },
];

const members: ProjectMember[] = [
  {
    userId: memberOneId,
    name: "Пётр Тестовый",
    email: "petr.test@example.com",
    role: "developer",
    joinedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    userId: memberTwoId,
    name: "Мария Проверяева",
    email: "maria.check@example.com",
    role: "developer",
    joinedAt: "2026-01-02T00:00:00.000Z",
  },
];

const createdTask: Task = {
  id: createdTaskId,
  key: "WEB-128",
  number: 128,
  projectId,
  title: "Тестовая задача",
  status: { id: statuses[0].id, name: statuses[0].name },
  priority: "medium",
  dueDate: null,
  position: "a0",
  assignee: null,
  author: { id: currentUserId, name: currentUserName },
  source: null,
  blockedReason: null,
  archivedAt: null,
  createdAt: "2026-11-17T10:00:00.000Z",
  updatedAt: "2026-11-17T10:00:00.000Z",
  description: "Тестовое описание задачи",
  checklist: [],
};

let postCount = 0;
let statusesCount = 0;
let membersCount = 0;
let failProject = false;
let failStatuses = false;
let projectRole: ProjectRole = "project_admin";

function mockCreateApi(
  options: {
    projectRole?: ProjectRole;
    failProject?: boolean;
    failStatuses?: boolean;
  } = {},
) {
  if (options.projectRole !== undefined) {
    projectRole = options.projectRole;
  }
  if (options.failProject !== undefined) {
    failProject = options.failProject;
  }
  if (options.failStatuses !== undefined) {
    failStatuses = options.failStatuses;
  }
  postCount = 0;
  statusesCount = 0;
  membersCount = 0;

  server.use(
    http.get(`${API_URL}/api/auth/me`, () => HttpResponse.json(currentUser)),
    http.get(`${API_URL}${getWorkspacesControllerFindMineUrl()}`, () =>
      HttpResponse.json([
        { id: workspaceId, name: "Тестовое пространство", role: "owner" },
      ]),
    ),
    http.get(
      `${API_URL}${getProjectsControllerFindOneUrl(workspaceId, projectId)}`,
      () =>
        failProject
          ? HttpResponse.json({ message: "Ошибка сервера" }, { status: 500 })
          : HttpResponse.json({
              id: projectId,
              key: "TST",
              name: "Тестовый проект",
              description: "",
              role: projectRole,
            }),
    ),
    http.get(
      `${API_URL}${getTasksControllerFindStatusesUrl(workspaceId, projectId)}`,
      () => {
        statusesCount += 1;
        return failStatuses
          ? HttpResponse.json({ message: "Ошибка сервера" }, { status: 500 })
          : HttpResponse.json(statuses);
      },
    ),
    http.get(
      `${API_URL}${getProjectMembersControllerFindAllUrl(workspaceId, projectId)}`,
      () => {
        membersCount += 1;
        return HttpResponse.json(members);
      },
    ),
    http.get(
      `${API_URL}${getTasksControllerFindAllUrl(workspaceId, projectId)}`,
      () => HttpResponse.json([]),
    ),
    http.post(
      `${API_URL}${getTasksControllerCreateUrl(workspaceId, projectId)}`,
      () => {
        postCount += 1;
        return HttpResponse.json(createdTask, { status: 201 });
      },
    ),
  );

  return {
    get statusesCount() {
      return statusesCount;
    },
    setFailStatuses(value: boolean) {
      failStatuses = value;
    },
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClient.setQueryData(sessionQueryKey, currentUser);

  const view = render(
    <QueryClientProvider client={queryClient}>
      <CreateTaskPage workspaceId={workspaceId} projectId={projectId} />
    </QueryClientProvider>,
  );

  return { ...view, queryClient };
}

async function waitForForm() {
  return screen.findByRole("button", { name: "Создать задачу" });
}

beforeEach(() => {
  push.mockClear();
  back.mockClear();
  replace.mockClear();
  toastSuccess.mockClear();
  toastError.mockClear();
  postCount = 0;
  statusesCount = 0;
  membersCount = 0;
  failProject = false;
  failStatuses = false;
  projectRole = "project_admin";
});

describe("CreateTaskPage", () => {
  it("рендерит шапку, крошки, подзаголовок, строку проекта и read-only автора", async () => {
    mockCreateApi();
    renderPage();

    await waitForForm();

    expect(
      screen.getByRole("heading", { level: 1, name: "Новая задача" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Новая задача без исходного сообщения",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Тестовый проект · Идентификатор будет присвоен после создания",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Тестовый проект" }),
    ).toHaveAttribute("href", `/${workspaceId}/projects/${projectId}`);
    const breadcrumbsNav = screen.getByRole("navigation", {
      name: BREADCRUMBS_ARIA_LABEL,
    });
    expect(
      within(breadcrumbsNav).getByText("Тестовое пространство"),
    ).toBeInTheDocument();
    expect(
      within(breadcrumbsNav).getByRole("link", { name: "Тестовый проект" }),
    ).toHaveAttribute("href", `/${workspaceId}/projects/${projectId}`);
    expect(
      within(breadcrumbsNav).getByText("Новая задача"),
    ).toBeInTheDocument();
    expect(
      within(breadcrumbsNav).queryByRole("link", { name: "Новая задача" }),
    ).toBeNull();
    expect(screen.getByText(currentUserName)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Автор" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Автор" })).toBeNull();
    expect(
      screen.getByText(
        "Исполнитель получит уведомление после создания задачи.",
      ),
    ).toBeInTheDocument();
  });

  it("не подставляет демо-значения макета и ставит дефолты статуса, приоритета и исполнителя", async () => {
    mockCreateApi();
    renderPage();

    await waitForForm();

    expect(screen.getByLabelText("Название")).toHaveValue("");
    expect(screen.getByLabelText("Описание")).toHaveValue("");
    expect(screen.getByLabelText("Срок")).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Статус" })).toHaveTextContent(
      "Нужно сделать",
    );
    expect(
      screen.getByRole("combobox", { name: "Приоритет" }),
    ).toHaveTextContent("Средний");
    expect(
      screen.getByRole("combobox", { name: "Исполнитель" }),
    ).toHaveTextContent("Без исполнителя");
    expect(screen.getByText("Пока нет пунктов")).toBeInTheDocument();
    expect(screen.queryByText("Форма запроса ссылки")).toBeNull();
    expect(
      screen.queryByDisplayValue("Добавить вход по одноразовой ссылке"),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "+ Прикрепить файл" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "+ Связать сообщение" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("checkbox", { name: "Отметить блокировку" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(postCount).toBe(0);
  });

  it("управляет чеклистом: добавление кнопкой и Enter без отправки формы, отметка и удаление", async () => {
    const user = userEvent.setup();
    mockCreateApi();
    renderPage();

    await waitForForm();

    await user.type(screen.getByLabelText("Название"), "Задача с пунктами");
    const draft = screen.getByLabelText("Новый пункт чеклиста");
    await user.type(draft, "  Первый пункт  ");
    await user.keyboard("{Enter}");

    expect(await screen.findByText("Первый пункт")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(postCount).toBe(0);
    expect(screen.queryByText("Введите название задачи")).toBeNull();
    expect(push).not.toHaveBeenCalled();

    await user.type(
      screen.getByLabelText("Новый пункт чеклиста"),
      "Второй пункт",
    );
    await user.click(screen.getByRole("button", { name: "Добавить" }));

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Второй пункт")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Новый пункт чеклиста"), "   ");
    await user.click(screen.getByRole("button", { name: "Добавить" }));

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(
      await screen.findByText("Введите текст пункта чеклиста"),
    ).toBeInTheDocument();

    const draftAfterError = screen.getByLabelText("Новый пункт чеклиста");
    await user.clear(draftAfterError);
    await user.type(draftAfterError, "а".repeat(201));
    await user.click(screen.getByRole("button", { name: "Добавить" }));

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    const draftLengthError = await screen.findByText(
      "Пункт чеклиста: не более 200 симв.",
    );
    expect(draftLengthError).toBeVisible();
    expect(screen.getByLabelText(CHECKLIST_DRAFT_ARIA_LABEL)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(draftLengthError.textContent ?? "").not.toMatch(/[A-Za-z]/);
    await user.clear(screen.getByLabelText(CHECKLIST_DRAFT_ARIA_LABEL));

    await user.click(screen.getByRole("checkbox", { name: "Первый пункт" }));

    await waitFor(() =>
      expect(
        screen.getByRole("checkbox", { name: "Первый пункт" }),
      ).toHaveAttribute("aria-checked", "true"),
    );
    expect(
      screen.getByRole("checkbox", { name: "Первый пункт" }),
    ).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Удалить пункт 2" }));

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("Первый пункт")).toBeInTheDocument();
    expect(postCount).toBe(0);
  });

  it("исполнитель выбирается только из участников проекта", async () => {
    const user = userEvent.setup();
    mockCreateApi();
    renderPage();

    await waitForForm();

    await user.click(screen.getByRole("combobox", { name: "Исполнитель" }));
    const options = await screen.findAllByRole("option");

    expect(options).toHaveLength(3);
    expect(options.map((option) => option.textContent)).toEqual([
      "Без исполнителя",
      members[0].name,
      members[1].name,
    ]);

    await user.click(
      await screen.findByRole("option", { name: members[1].name }),
    );

    expect(
      screen.getByRole("combobox", { name: "Исполнитель" }),
    ).toHaveTextContent(members[1].name);
  });

  it("статусы загружаются из API, первая колонка по умолчанию, статус и приоритет переключаются", async () => {
    const user = userEvent.setup();
    const control = mockCreateApi();
    renderPage();

    await waitForForm();

    expect(control.statusesCount).toBe(1);
    expect(screen.getByRole("combobox", { name: "Статус" })).toHaveTextContent(
      "Нужно сделать",
    );
    expect(
      screen.getByRole("combobox", { name: "Приоритет" }),
    ).toHaveTextContent("Средний");

    await user.click(screen.getByRole("combobox", { name: "Статус" }));
    await user.click(await screen.findByRole("option", { name: "Готово" }));

    expect(screen.getByRole("combobox", { name: "Статус" })).toHaveTextContent(
      "Готово",
    );

    await user.click(screen.getByRole("combobox", { name: "Приоритет" }));
    await user.click(await screen.findByRole("option", { name: "Срочный" }));

    expect(
      screen.getByRole("combobox", { name: "Приоритет" }),
    ).toHaveTextContent("Срочный");
  });

  it("не-участнику проекта показывает пояснение и не запрашивает статусы и участников", async () => {
    mockCreateApi({ projectRole: null });
    renderPage();

    expect(
      await screen.findByText(
        "Создание задач доступно только участникам проекта.",
      ),
    ).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(statusesCount).toBe(0);
    expect(membersCount).toBe(0);
    expect(screen.queryByRole("button", { name: "Создать задачу" })).toBeNull();
  });

  it("при ошибке загрузки проекта или статусов показывает ошибку и кнопку Повторить, повторная загрузка работает", async () => {
    const user = userEvent.setup();
    mockCreateApi({ failProject: true });
    const firstRender = renderPage();

    expect(
      await screen.findByText(
        "Не удалось загрузить проект. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Повторить" }),
    ).toBeInTheDocument();

    failProject = false;
    await user.click(screen.getByRole("button", { name: "Повторить" }));

    await waitForForm();
    firstRender.unmount();

    const control = mockCreateApi({ failProject: false, failStatuses: true });
    renderPage();

    expect(
      await screen.findByText(
        "Не удалось загрузить статусы проекта. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Повторить" }),
    ).toBeInTheDocument();

    control.setFailStatuses(false);
    const statusesCountBefore = control.statusesCount;
    await user.click(screen.getByRole("button", { name: "Повторить" }));

    await screen.findByRole("button", { name: "Создать задачу" });
    expect(control.statusesCount).toBeGreaterThan(statusesCountBefore);
    expect(
      screen.queryByText(
        "Не удалось загрузить статусы проекта. Попробуйте ещё раз.",
      ),
    ).toBeNull();
  });

  it("клиентская валидация названия блокирует POST с русскими ошибками", async () => {
    const user = userEvent.setup();
    mockCreateApi();
    renderPage();

    await waitForForm();

    await user.click(screen.getByRole("button", { name: "Создать задачу" }));

    expect(
      await screen.findByText("Введите название задачи"),
    ).toBeInTheDocument();
    expect(postCount).toBe(0);

    const titleInput = screen.getByLabelText("Название");
    await user.clear(titleInput);
    await user.type(titleInput, "   ");
    await user.click(screen.getByRole("button", { name: "Создать задачу" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Название")).toHaveAttribute(
        "aria-invalid",
        "true",
      ),
    );
    expect(screen.getByText("Введите название задачи")).toBeTruthy();
    expect(postCount).toBe(0);
    await user.clear(titleInput);

    await user.type(titleInput, "а".repeat(201));
    await user.click(screen.getByRole("button", { name: "Создать задачу" }));

    const titleMaxError = await screen.findByText(/не более 200 симв\./);
    expect(titleMaxError).toBeTruthy();
    expect(titleMaxError.textContent ?? "").not.toMatch(/[A-Za-z]/);
    expect(postCount).toBe(0);
    expect(screen.queryByText(/Too big|String must contain/)).toBeNull();
  });
});
