import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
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
  getTasksControllerFindAllUrl,
  getTasksControllerFindStatusesQueryKey,
  getTasksControllerFindStatusesUrl,
  getWorkspacesControllerFindMineUrl,
  sessionQueryKey,
} from "@/shared/api";
import { API_URL } from "@/shared/config";

import {
  CHECKLIST_ADD_LABEL,
  CHECKLIST_DRAFT_ARIA_LABEL,
  MEMBERS_LOAD_ERROR_TEXT,
  MEMBERS_LOADING_TEXT,
  PROJECT_LOADER_LABEL,
  RETRY_LABEL,
  STATUSES_EMPTY_TEXT,
  STATUSES_LOADER_LABEL,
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

type SetupApiOverrides = {
  projectDelay?: boolean;
  statusesDelay?: boolean;
  statusesEmpty?: boolean;
  membersDelay?: boolean;
  failMembers?: boolean;
  failStatusesRefetch?: boolean;
  failPostOnce?: boolean;
};

type ApiState = {
  statusesCount: number;
  failMembers: boolean;
  failStatusesRefetch: boolean;
  postCount: number;
};

function setupApi(overrides: SetupApiOverrides = {}): ApiState {
  const state: ApiState = {
    statusesCount: 0,
    failMembers: overrides.failMembers ?? false,
    failStatusesRefetch: overrides.failStatusesRefetch ?? false,
    postCount: 0,
  };

  server.use(
    http.get(`${API_URL}/api/auth/me`, () => HttpResponse.json(currentUser)),
    http.get(`${API_URL}${getWorkspacesControllerFindMineUrl()}`, () =>
      HttpResponse.json([
        { id: workspaceId, name: "Тестовое пространство", role: "owner" },
      ]),
    ),
    http.get(
      `${API_URL}${getProjectsControllerFindOneUrl(workspaceId, projectId)}`,
      async () => {
        if (overrides.projectDelay) {
          await delay(250);
        }
        return HttpResponse.json({
          id: projectId,
          key: "TST",
          name: "Тестовый проект",
          description: "",
          role: "project_admin",
        });
      },
    ),
    http.get(
      `${API_URL}${getTasksControllerFindStatusesUrl(workspaceId, projectId)}`,
      async () => {
        state.statusesCount += 1;
        if (state.failStatusesRefetch) {
          return HttpResponse.json(
            { message: "Ошибка сервера" },
            { status: 500 },
          );
        }
        if (overrides.statusesEmpty) {
          return HttpResponse.json([]);
        }
        if (overrides.statusesDelay) {
          await delay(250);
        }
        return HttpResponse.json(statuses);
      },
    ),
    http.get(
      `${API_URL}${getProjectMembersControllerFindAllUrl(workspaceId, projectId)}`,
      async () => {
        if (overrides.membersDelay) {
          await delay(250);
        }
        if (state.failMembers) {
          return HttpResponse.json({ message: "err" }, { status: 500 });
        }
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
        state.postCount += 1;
        if (overrides.failPostOnce && state.postCount === 1) {
          return HttpResponse.json(
            {
              statusCode: 400,
              message: "err",
              error: "Bad Request",
              errorCode: "validation_failed",
              errors: [
                {
                  path: "checklist.0.text",
                  code: "too_big",
                  message: "ENGLISH",
                },
              ],
            },
            { status: 400 },
          );
        }
        return HttpResponse.json(createdTask, { status: 201 });
      },
    ),
  );

  return state;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClient.setQueryData(sessionQueryKey, currentUser);

  const renderResult = render(
    <QueryClientProvider client={queryClient}>
      <CreateTaskPage workspaceId={workspaceId} projectId={projectId} />
    </QueryClientProvider>,
  );

  return { queryClient, ...renderResult };
}

const CHECKLIST_SERVER_ERROR_TEXT = "Пункт чеклиста: не более 200 симв.";

// Серверная ошибка чеклиста рендерится отдельным FieldError без id,
// в отличие от ошибки черновика (id="task-checklist-draft-error").
function getChecklistServerError() {
  return screen
    .queryAllByRole("alert")
    .find(
      (element) =>
        element.textContent === CHECKLIST_SERVER_ERROR_TEXT &&
        element.id === "",
    );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("CreateTaskPage состояния", () => {
  it("пока загружается проект, показывает loader проекта и не показывает форму", async () => {
    setupApi({ projectDelay: true });
    renderPage();

    expect(
      await screen.findByRole("status", { name: PROJECT_LOADER_LABEL }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Создать задачу" })).toBeNull();
  });

  it("пока загружаются статусы, показывает loader статусов и не монтирует форму", async () => {
    setupApi({ statusesDelay: true });
    renderPage();

    expect(
      await screen.findByRole("status", { name: STATUSES_LOADER_LABEL }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Создать задачу" })).toBeNull();
  });

  it("при пустом списке статусов с сервера показывает пояснение и не даёт отправить форму", async () => {
    const state = setupApi({ statusesEmpty: true });
    renderPage();

    expect(await screen.findByText(STATUSES_EMPTY_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Создать задачу" })).toBeNull();
    expect(state.postCount).toBe(0);
  });

  it("при ошибке загрузки участников форма доступна, селект исполнителя disabled, повторная загрузка включает селект", async () => {
    const user = userEvent.setup();
    const state = setupApi({ failMembers: true });
    renderPage();

    await screen.findByLabelText("Название");
    expect(
      await screen.findByText(MEMBERS_LOAD_ERROR_TEXT),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Исполнитель" }),
    ).toBeDisabled();

    state.failMembers = false;
    await user.click(screen.getByRole("button", { name: RETRY_LABEL }));

    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Исполнитель" }),
      ).toBeEnabled(),
    );
  });

  it("во время загрузки участников показывает текст загрузки и держит селект исполнителя disabled", async () => {
    setupApi({ membersDelay: true });
    renderPage();

    expect(await screen.findByText(MEMBERS_LOADING_TEXT)).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Исполнитель" }),
    ).toBeDisabled();
  });

  it("ошибка фоновой перезагрузки статусов не размонтирует форму и не сбрасывает введённое название", async () => {
    const user = userEvent.setup();
    const state = setupApi();
    const { queryClient } = renderPage();

    await screen.findByRole("button", { name: "Создать задачу" });
    await user.type(screen.getByLabelText("Название"), "Мой черновик названия");

    state.failStatusesRefetch = true;
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: getTasksControllerFindStatusesQueryKey(
          workspaceId,
          projectId,
        ),
      });
    });

    await waitFor(() => expect(state.statusesCount).toBeGreaterThanOrEqual(2));
    expect(screen.getByLabelText("Название")).toHaveValue(
      "Мой черновик названия",
    );
    expect(
      screen.getByRole("button", { name: "Создать задачу" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "Не удалось загрузить статусы проекта. Попробуйте ещё раз.",
      ),
    ).toBeNull();
  });

  it("серверная ошибка чеклиста после 400 исчезает при редактировании черновика чеклиста", async () => {
    const user = userEvent.setup();
    setupApi({ failPostOnce: true });
    renderPage();

    await screen.findByRole("button", { name: "Создать задачу" });
    await user.type(screen.getByLabelText("Название"), "Тестовая задача");
    await user.type(screen.getByLabelText(CHECKLIST_DRAFT_ARIA_LABEL), "Пункт");
    await user.click(screen.getByRole("button", { name: CHECKLIST_ADD_LABEL }));
    expect(await screen.findByText("Пункт")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Создать задачу" }));

    await waitFor(() => expect(getChecklistServerError()).toBeInTheDocument());

    await user.type(screen.getByLabelText(CHECKLIST_DRAFT_ARIA_LABEL), "x");

    await waitFor(() => expect(getChecklistServerError()).toBeUndefined());
  });
});
