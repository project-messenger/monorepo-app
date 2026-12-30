import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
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
  getTasksControllerFindAllQueryKey,
  getTasksControllerFindAllUrl,
  getTasksControllerFindStatusesUrl,
  getWorkspacesControllerFindMineUrl,
  sessionQueryKey,
} from "@/shared/api";
import { API_URL } from "@/shared/config";

import { CreateTaskPage } from "./create-task-page";

const { push, back, replace } = vi.hoisted(() => ({
  push: vi.fn(),
  back: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back, replace }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

const { toastSuccess, toastError } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

const originalHistoryLength = window.history.length;

const workspaceId = "6f1c1c3e-1111-4111-8111-111111111111";
const projectId = "6f1c1c3e-2222-4222-8222-222222222222";
const statusTodoId = "6f1c1c3e-3333-4333-8333-333333333333";
const statusDoneId = "6f1c1c3e-4444-4444-8444-444444444444";
const currentUserId = "6f1c1c3e-5555-4555-8555-555555555555";
const currentUserName = "Тест Автор";
const memberOneId = "6f1c1c3e-6666-4666-8666-666666666666";
const memberTwoId = "6f1c1c3e-7777-4777-8777-777777777777";
const createdTaskId = "6f1c1c3e-8888-4888-8888-888888888888";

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

function buildCreatedTask(body: Record<string, unknown>): Task {
  const title = typeof body.title === "string" ? body.title : "Тестовая задача";
  const status =
    statuses.find((item) => item.id === body.statusId) ?? statuses[0];
  return {
    id: createdTaskId,
    key: "WEB-128",
    number: 128,
    projectId,
    title,
    status: { id: status.id, name: status.name },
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
}

let postCount = 0;
let postedBodies: Record<string, unknown>[] = [];

function mockApi() {
  postCount = 0;
  postedBodies = [];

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
        HttpResponse.json({
          id: projectId,
          key: "TST",
          name: "Тестовый проект",
          description: "",
          role: "project_admin",
        }),
    ),
    http.get(
      `${API_URL}${getTasksControllerFindStatusesUrl(workspaceId, projectId)}`,
      () => HttpResponse.json(statuses),
    ),
    http.get(
      `${API_URL}${getProjectMembersControllerFindAllUrl(workspaceId, projectId)}`,
      () => HttpResponse.json(members),
    ),
    http.get(
      `${API_URL}${getTasksControllerFindAllUrl(workspaceId, projectId)}`,
      () => HttpResponse.json([]),
    ),
    http.post(
      `${API_URL}${getTasksControllerCreateUrl(workspaceId, projectId)}`,
      async ({ request }) => {
        postCount += 1;
        const body = (await request.json()) as Record<string, unknown>;
        postedBodies.push(body);
        return HttpResponse.json(buildCreatedTask(body), { status: 201 });
      },
    ),
  );
}

function renderPage(options: { seedTasksList?: boolean } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClient.setQueryData(sessionQueryKey, currentUser);
  if (options.seedTasksList) {
    queryClient.setQueryData(
      getTasksControllerFindAllQueryKey(workspaceId, projectId),
      [],
    );
  }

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

async function addChecklistItem(
  user: ReturnType<typeof userEvent.setup>,
  text: string,
) {
  await user.type(screen.getByLabelText("Новый пункт чеклиста"), text);
  await user.click(screen.getByRole("button", { name: "Добавить" }));
}

async function fillDueDate(
  user: ReturnType<typeof userEvent.setup>,
  value: string,
) {
  const input = screen.getByLabelText("Срок");
  await user.type(input, value);
  if ((input as HTMLInputElement).value !== value) {
    await user.clear(input);
    await user.type(input, "20261119");
  }
  if ((input as HTMLInputElement).value !== value) {
    await user.clear(input);
    await user.type(input, "11/19/2026");
  }
  expect(input).toHaveValue(value);
}

beforeEach(() => {
  vi.clearAllMocks();
  postCount = 0;
  postedBodies = [];
  Object.defineProperty(window.history, "length", {
    value: originalHistoryLength,
    configurable: true,
  });
});

describe("CreateTaskPage submit", () => {
  it("создаёт задачу с минимальными полями: без source, пустых опционалов, автора и блокировки, инвалидирует список и ведёт на /tasks", async () => {
    const user = userEvent.setup();
    mockApi();
    const { queryClient } = renderPage({ seedTasksList: true });

    await waitForForm();

    await user.type(screen.getByLabelText("Название"), "  Первая задача  ");
    await user.click(screen.getByRole("button", { name: "Создать задачу" }));

    await waitFor(() => expect(postedBodies).toHaveLength(1));
    expect(postCount).toBe(1);
    expect(postedBodies[0]).toEqual({
      title: "Первая задача",
      statusId: statuses[0].id,
      priority: "medium",
    });
    expect("source" in postedBodies[0]).toBe(false);
    expect(
      queryClient.getQueryState(
        getTasksControllerFindAllQueryKey(workspaceId, projectId),
      )?.isInvalidated,
    ).toBe(true);
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Задача WEB-128 создана"),
    );
    expect(replace).toHaveBeenCalledWith(
      `/${workspaceId}/projects/${projectId}/tasks?created=${createdTaskId}`,
    );
  });

  it("отправляет выбранные значения: исполнитель userId, описание, дата, чеклист с isDone, приоритет, статус", async () => {
    const user = userEvent.setup();
    mockApi();
    renderPage();

    await waitForForm();

    await user.type(screen.getByLabelText("Название"), "Полная задача");
    await user.type(screen.getByLabelText("Описание"), "Описание задачи");
    await fillDueDate(user, "2026-11-19");

    await user.click(screen.getByRole("combobox", { name: "Исполнитель" }));
    await user.click(
      await screen.findByRole("option", { name: "Мария Проверяева" }),
    );

    await user.click(screen.getByRole("combobox", { name: "Приоритет" }));
    await user.click(await screen.findByRole("option", { name: "Срочный" }));

    await user.click(screen.getByRole("combobox", { name: "Статус" }));
    await user.click(await screen.findByRole("option", { name: "Готово" }));

    await addChecklistItem(user, "Первый");
    await addChecklistItem(user, "Второй");

    const firstCheckbox = screen.getByRole("checkbox", { name: "Первый" });
    await user.click(firstCheckbox);
    await waitFor(() => expect(firstCheckbox).toBeChecked());

    await user.click(screen.getByRole("button", { name: "Создать задачу" }));

    await waitFor(() => expect(postedBodies).toHaveLength(1));
    const body = postedBodies[0];
    expect(body.assigneeId).toBe(memberTwoId);
    expect(body.assigneeId).not.toBe("none");
    expect(body.description).toBe("Описание задачи");
    expect(body.dueDate).toBe("2026-11-19");
    expect(body.priority).toBe("urgent");
    expect(body.statusId).toBe(statuses[1].id);
    expect(body.checklist).toEqual([
      { text: "Первый", isDone: true },
      { text: "Второй", isDone: false },
    ]);
    expect("source" in body).toBe(false);
  });

  it("блокирует повторную отправку и кнопку Отмена на время запроса", async () => {
    const user = userEvent.setup();
    mockApi();
    server.use(
      http.post(
        `${API_URL}${getTasksControllerCreateUrl(workspaceId, projectId)}`,
        async ({ request }) => {
          postCount += 1;
          const body = (await request.json()) as Record<string, unknown>;
          postedBodies.push(body);
          await delay(200);
          return HttpResponse.json(buildCreatedTask(body), { status: 201 });
        },
      ),
    );
    renderPage();

    await waitForForm();

    await user.type(screen.getByLabelText("Название"), "Задача с задержкой");
    await user.dblClick(screen.getByRole("button", { name: "Создать задачу" }));

    expect(
      screen.getByRole("button", { name: "Создать задачу" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Отмена" })).toBeDisabled();
    for (const label of [
      "Название",
      "Описание",
      "Срок",
      "Новый пункт чеклиста",
    ]) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    await user.click(screen.getByRole("button", { name: "Отмена" }));

    await waitFor(
      () => {
        expect(postedBodies).toHaveLength(1);
        expect(replace).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 },
    );
  });

  it("не отправляет повторный POST после успеха до смены страницы", async () => {
    const user = userEvent.setup();
    mockApi();
    renderPage();
    const submit = await waitForForm();
    await user.type(screen.getByLabelText("Название"), "Один раз");
    await user.click(submit);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledOnce());
    expect(submit).toBeDisabled();
    await user.click(submit);
    expect(postCount).toBe(1);
  });

  it("блокирует неполную дату и разрешает отправку после исправления", async () => {
    const user = userEvent.setup();
    mockApi();
    renderPage();
    const submit = await waitForForm();
    await user.type(screen.getByLabelText("Название"), "С датой");
    const date = screen.getByLabelText<HTMLInputElement>("Срок");
    const validity = vi
      .spyOn(date, "validity", "get")
      .mockReturnValueOnce({ ...date.validity, badInput: true });
    await user.click(submit);
    expect(await screen.findByText("Введите дату полностью")).toBeVisible();
    expect(postCount).toBe(0);
    validity.mockRestore();
    await fillDueDate(user, "2026-11-19");
    await user.click(submit);
    await waitFor(() => expect(postedBodies[0]?.dueDate).toBe("2026-11-19"));
  });

  it("при 400 validation_failed показывает русские ошибки поля, чеклиста и формы без текста сервера", async () => {
    const user = userEvent.setup();
    mockApi();
    server.use(
      http.post(
        `${API_URL}${getTasksControllerCreateUrl(workspaceId, projectId)}`,
        async ({ request }) => {
          postCount += 1;
          const body = (await request.json()) as Record<string, unknown>;
          postedBodies.push(body);
          return HttpResponse.json(
            {
              statusCode: 400,
              message: "ENGLISH SERVER MESSAGE",
              error: "Bad Request",
              errorCode: "validation_failed",
              errors: [
                {
                  path: "title",
                  code: "too_small",
                  message: "ENGLISH SERVER MESSAGE",
                },
                {
                  path: "checklist.0.text",
                  code: "too_big",
                  message: "ENGLISH",
                },
              ],
            },
            { status: 400 },
          );
        },
      ),
    );
    renderPage();

    await waitForForm();

    await user.type(screen.getByLabelText("Название"), "Задача с ошибкой");
    await addChecklistItem(user, "Пункт");
    await user.click(screen.getByRole("button", { name: "Создать задачу" }));

    expect(
      await screen.findByText(
        "Не удалось создать задачу. Проверьте поля формы и выбранные значения.",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Пункт чеклиста: не более 200 симв."),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Введите название задачи"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Название")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.queryByText(/ENGLISH SERVER MESSAGE/)).toBeNull();
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Создать задачу" }),
      ).not.toBeDisabled();
      expect(screen.getByRole("button", { name: "Отмена" })).not.toBeDisabled();
    });
  });

  it("при 403, 404 и 500 показывает разные русские сообщения формы", async () => {
    const user = userEvent.setup();
    mockApi();

    const cases: Array<[number, string]> = [
      [403, "У вас нет прав на создание задачи в этом проекте."],
      [
        404,
        "Проект, статус или исполнитель недоступны. Обновите данные и попробуйте снова.",
      ],
      [500, "Сервер не смог создать задачу. Попробуйте ещё раз позже."],
    ];

    for (const [status, expectedText] of cases) {
      server.use(
        http.post(
          `${API_URL}${getTasksControllerCreateUrl(workspaceId, projectId)}`,
          async ({ request }) => {
            postCount += 1;
            const body = (await request.json()) as Record<string, unknown>;
            postedBodies.push(body);
            return HttpResponse.json(
              { statusCode: status, message: "err", error: "err" },
              { status },
            );
          },
        ),
      );

      const { unmount } = renderPage();
      await waitForForm();
      await user.type(screen.getByLabelText("Название"), "Задача");
      await user.click(screen.getByRole("button", { name: "Создать задачу" }));
      expect(await screen.findByText(expectedText)).toBeInTheDocument();
      unmount();
    }

    expect(postedBodies).toHaveLength(3);
  });

  it.each([1, 5])(
    "Отмена ведёт в список без POST при длине истории %i",
    async (length) => {
      const user = userEvent.setup();
      mockApi();
      renderPage();
      Object.defineProperty(window.history, "length", {
        value: length,
        configurable: true,
      });
      await waitForForm();
      await user.click(screen.getByRole("button", { name: "Отмена" }));
      expect(replace).toHaveBeenCalledWith(
        `/${workspaceId}/projects/${projectId}/tasks`,
      );
      expect(back).not.toHaveBeenCalled();
      expect(postCount).toBe(0);
    },
  );

  it("проверяет черновик и автоматически добавляет его ровно один раз", async () => {
    const user = userEvent.setup();
    mockApi();
    renderPage();
    const submit = await waitForForm();
    await addChecklistItem(user, "Первый");
    const draft = screen.getByLabelText("Новый пункт чеклиста");
    await user.type(draft, "   ");
    await user.click(submit);
    expect(
      await screen.findByText("Введите текст пункта чеклиста"),
    ).toBeVisible();
    expect(postCount).toBe(0);
    await user.type(draft, "Второй ");
    await user.click(submit);
    await screen.findByText("Введите название задачи");
    await user.type(screen.getByLabelText("Название"), "Задача");
    await user.click(submit);
    await waitFor(() =>
      expect(postedBodies[0]?.checklist).toEqual([
        { text: "Первый", isDone: false },
        { text: "Второй", isDone: false },
      ]),
    );
  });

  it("после ошибки сабмита повторная попытка сбрасывает form-level ошибку и успешно создаёт задачу", async () => {
    const user = userEvent.setup();
    mockApi();
    let failNext = true;
    server.use(
      http.post(
        `${API_URL}${getTasksControllerCreateUrl(workspaceId, projectId)}`,
        async ({ request }) => {
          postCount += 1;
          const body = (await request.json()) as Record<string, unknown>;
          postedBodies.push(body);
          if (failNext) {
            failNext = false;
            return HttpResponse.json(
              { statusCode: 400, message: "err", error: "Bad Request" },
              { status: 400 },
            );
          }
          return HttpResponse.json(buildCreatedTask(body), { status: 201 });
        },
      ),
    );
    renderPage();

    await waitForForm();

    await user.type(screen.getByLabelText("Название"), "Первое название");
    await user.click(screen.getByRole("button", { name: "Создать задачу" }));

    expect(
      await screen.findByText(
        "Не удалось создать задачу. Проверьте поля формы и выбранные значения.",
      ),
    ).toBeInTheDocument();

    const titleInput = screen.getByLabelText("Название");
    await user.clear(titleInput);
    await user.type(titleInput, "Новое название");
    await user.click(screen.getByRole("button", { name: "Создать задачу" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText(
        "Не удалось создать задачу. Проверьте поля формы и выбранные значения.",
      ),
    ).toBeNull();
  });
});
