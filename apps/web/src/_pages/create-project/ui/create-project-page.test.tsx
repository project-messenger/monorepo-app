import { Activity } from "react";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AuthGuard,
  AuthProvider,
  clearSession,
  storeSessionUser,
} from "@/features/auth";
import { server } from "@/shared/api/mocks/node";
import {
  type Project,
  type WorkspaceMember,
  getProjectsControllerFindAllQueryKey,
  getProjectsControllerFindAllQueryOptions,
  sessionQueryKey,
} from "@/shared/api";
import { API_URL, ROUTES } from "@/shared/config";

import {
  MEMBERS_RETRY_LABEL,
  SUBMIT_PROJECT_PENDING_LABEL,
} from "../model/create-project-form";
import { CREATE_PROJECT_SUCCESS_MESSAGE } from "../model/use-create-project-form";
import {
  readProjectDraft,
  saveProjectDraft,
} from "../model/project-draft-storage";
import { CreateProjectPage } from "./create-project-page";

const push = vi.fn();
const replace = vi.fn();
const emptySearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace, back: vi.fn() }),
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

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";
const projectId = "6f1c1c3e-0000-4000-8000-000000000003";
const projectName = "Запуск орбиты";
const creatorId = "6f1c1c3e-0000-4000-8000-000000000002";
const creatorName = "Анна Смирнова";
const creator = {
  userId: creatorId,
  name: creatorName,
  email: "anna@orbital.team",
  role: "owner" as const,
  joinedAt: "2026-01-01T00:00:00Z",
};
const colleague = {
  userId: "6f1c1c3e-0000-4000-8000-000000000004",
  name: "Пётр Орлов",
  email: "petr@orbital.team",
  role: "member" as const,
  joinedAt: "2026-01-02T00:00:00Z",
};

function mockApi(
  role: "owner" | "admin" | "member" = "owner",
  members: WorkspaceMember[] = [],
) {
  server.use(
    http.get(`${API_URL}/api/auth/me`, () =>
      HttpResponse.json({
        id: creatorId,
        name: creatorName,
        email: "anna@orbital.team",
      }),
    ),
    http.get(`${API_URL}/api/workspaces/${workspaceId}`, () =>
      HttpResponse.json({ id: workspaceId, name: "Orbital", role }),
    ),
    http.get(`${API_URL}/api/workspaces/${workspaceId}/members`, () =>
      HttpResponse.json(members),
    ),
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const view = render(
    <QueryClientProvider client={queryClient}>
      <CreateProjectPage workspaceId={workspaceId} />
    </QueryClientProvider>,
  );

  return { ...view, queryClient };
}

function renderGuardedPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AuthGuard mode="protected">
          <CreateProjectPage workspaceId={workspaceId} />
        </AuthGuard>
      </AuthProvider>
    </QueryClientProvider>,
  );

  return { ...view, queryClient };
}

function renderActivityPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const tree = (mode: "visible" | "hidden") => (
    <QueryClientProvider client={queryClient}>
      <Activity mode={mode}>
        <CreateProjectPage workspaceId={workspaceId} />
      </Activity>
    </QueryClientProvider>
  );

  const view = render(tree("visible"));

  return {
    ...view,
    queryClient,
    setActivityMode: (mode: "visible" | "hidden") => view.rerender(tree(mode)),
  };
}

// Кнопка отправки появляется сразу, но включается только после загрузки прав.
async function findSubmitButton() {
  const button = await screen.findByRole("button", {
    name: /Создать проект/,
  });
  await waitFor(() => expect(button).toBeEnabled());

  return button;
}

async function fillProjectFields(
  user: ReturnType<typeof userEvent.setup>,
  { key = "SITE", name = projectName }: { key?: string; name?: string } = {},
) {
  await user.type(await screen.findByLabelText("Ключ проекта"), key);
  await user.type(await screen.findByLabelText("Название проекта"), name);
}

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
  toastSuccess.mockClear();
  toastError.mockClear();
  window.sessionStorage.clear();
});

describe("CreateProjectPage", () => {
  it("показывает шапку, форму и панель после создания", async () => {
    mockApi();
    const { container } = renderPage();

    expect(
      screen.getByRole("heading", { level: 1, name: "Новый проект" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Дайте команде общий фокус",
      }),
    ).toBeInTheDocument();

    // Форма ждёт данные пространства, поэтому кнопка появляется асинхронно.
    const submitButton = await screen.findByRole("button", {
      name: /Создать проект/,
    });
    // Карточка формы намеренно без заголовка: название уже в шапке страницы.
    const form = container.querySelector("form");
    expect(form).not.toBeNull();
    if (form) {
      expect(within(form).queryByRole("heading")).toBeNull();
    }
    expect(submitButton).toBeVisible();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "После создания проекта",
      }),
    ).toBeInTheDocument();
  });

  it("не даёт отправить форму участнику пространства и сообщает toast", async () => {
    let posted = false;
    mockApi("member");
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () => {
        posted = true;

        return HttpResponse.json(
          {
            id: projectId,
            name: projectName,
            key: "SITE",
            description: "",
            role: "project_admin",
          },
          { status: 201 },
        );
      }),
    );

    const user = userEvent.setup();
    renderPage();

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Создавать проекты могут владелец и администратор пространства",
      ),
    );
    expect(
      await screen.findByRole("button", { name: /Создать проект/ }),
    ).toBeInTheDocument();
    const submitButton = await screen.findByRole("button", {
      name: /Создать проект/,
    });
    await waitFor(() => expect(submitButton).toBeDisabled());
    await user.click(submitButton);
    expect(posted).toBe(false);
  });

  it("не отправляет форму с пустым ключом", async () => {
    let posted = false;
    mockApi();
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () => {
        posted = true;

        return HttpResponse.json(
          {
            id: projectId,
            key: "SITE",
            name: projectName,
            description: "",
            role: "project_admin",
          },
          { status: 201 },
        );
      }),
    );

    const user = userEvent.setup();
    renderPage();

    await user.type(
      await screen.findByLabelText("Название проекта"),
      projectName,
    );
    expect(screen.getByLabelText("Ключ проекта")).toBeRequired();
    await user.click(await findSubmitButton());

    expect(await screen.findByText("Введите ключ проекта")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("показывает подсказку формата ключа и не отправляет форму", async () => {
    let posted = false;
    mockApi();
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () => {
        posted = true;
        return HttpResponse.json({}, { status: 201 });
      }),
    );

    const user = userEvent.setup();
    renderPage();

    await fillProjectFields(user, { key: "1SITE" });
    await user.click(await findSubmitButton());

    expect(
      await screen.findByText(
        "Ключ проекта: 2–10 символов A–Z и 0–9, начиная с буквы",
      ),
    ).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("отправляет очищенный ключ в верхнем регистре", async () => {
    let postedBody: unknown;
    mockApi();
    server.use(
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects`,
        async ({ request }) => {
          postedBody = await request.json();

          return HttpResponse.json(
            {
              id: projectId,
              key: "SITE",
              name: projectName,
              description: "",
              role: "project_admin",
            },
            { status: 201 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    renderPage();

    await fillProjectFields(user, { key: "  site " });
    await user.click(await findSubmitButton());

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(CREATE_PROJECT_SUCCESS_MESSAGE),
    );
    expect(postedBody).toMatchObject({ key: "SITE", name: projectName });
  });

  it("показывает toast, если ключ проекта уже занят", async () => {
    mockApi();
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () =>
        HttpResponse.json(
          { errorCode: "project_key_taken", message: "Key taken" },
          { status: 409 },
        ),
      ),
    );

    const user = userEvent.setup();
    renderPage();

    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Проект с таким ключом уже есть"),
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("не отправляет форму с пустым названием", async () => {
    let posted = false;
    mockApi();
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () => {
        posted = true;

        return HttpResponse.json(
          {
            id: projectId,
            key: "SITE",
            name: "",
            description: "",
            role: "project_admin",
          },
          { status: 201 },
        );
      }),
    );

    const user = userEvent.setup();
    renderPage();

    await user.click(await findSubmitButton());

    expect(
      await screen.findByText("Введите название проекта"),
    ).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("создаёт проект и переходит к участникам", async () => {
    let postedBody: unknown;
    mockApi();
    server.use(
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects`,
        async ({ request }) => {
          postedBody = await request.json();

          return HttpResponse.json(
            {
              id: projectId,
              name: projectName,
              key: "SITE",
              description: "",
              role: "project_admin",
            },
            { status: 201 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    const { queryClient } = renderPage();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(CREATE_PROJECT_SUCCESS_MESSAGE),
    );
    const body = postedBody as { name?: string } | null;
    expect(body).toMatchObject({ name: projectName });
    expect(push).toHaveBeenCalledWith(ROUTES.workspaceMembers(workspaceId));
    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();
    // Список проектов сбрасывается, чтобы сайдбар увидел новый проект.
    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: getProjectsControllerFindAllQueryKey(workspaceId),
      }),
    );
    invalidateSpy.mockRestore();
  });

  it("восстанавливает черновик формы для того же пользователя и пространства", async () => {
    mockApi();
    saveProjectDraft(creatorId, workspaceId, {
      key: "SITE",
      name: projectName,
      description: "Описание проекта",
      members: [],
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("SITE");
      expect(screen.getByLabelText("Название проекта")).toHaveValue(
        projectName,
      );
      expect(screen.getByLabelText("Описание")).toHaveValue("Описание проекта");
    });
  });

  it("сохраняет введённый черновик при размонтировании", async () => {
    mockApi();
    const { unmount } = renderPage();
    const user = userEvent.setup();

    await fillProjectFields(user);

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: projectName,
      }),
    );

    unmount();

    expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
      key: "SITE",
      name: projectName,
    });
    expect(
      readProjectDraft("другой-пользователь", workspaceId),
    ).toBeUndefined();
    expect(readProjectDraft(creatorId, "другое-пространство")).toBeUndefined();
  });

  it("очищает черновик при отмене", async () => {
    mockApi();
    const user = userEvent.setup();
    renderPage();

    await fillProjectFields(user);

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: projectName,
      }),
    );

    await user.click(await screen.findByRole("button", { name: "Отмена" }));

    expect(push).toHaveBeenCalledWith(ROUTES.workspaceMembers(workspaceId));
    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();
  });

  it("не восстанавливает черновик после успешного создания через Activity", async () => {
    mockApi();
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () =>
        HttpResponse.json(
          {
            id: projectId,
            key: "SITE",
            name: projectName,
            description: "",
            role: "project_admin",
          },
          { status: 201 },
        ),
      ),
    );

    const user = userEvent.setup();
    const { setActivityMode } = renderActivityPage();

    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(CREATE_PROJECT_SUCCESS_MESSAGE),
    );
    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();

    setActivityMode("hidden");
    setActivityMode("visible");

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("");
      expect(screen.getByLabelText("Название проекта")).toHaveValue("");
    });
    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();
  });

  it("не восстанавливает черновик после отмены через Activity", async () => {
    mockApi();
    const user = userEvent.setup();
    const { setActivityMode } = renderActivityPage();

    await fillProjectFields(user);

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: projectName,
      }),
    );

    await user.click(await screen.findByRole("button", { name: "Отмена" }));

    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();

    setActivityMode("hidden");
    setActivityMode("visible");

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("");
      expect(screen.getByLabelText("Название проекта")).toHaveValue("");
    });
    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();
  });

  it("сохраняет незавершённый черновик при обычном скрытии через Activity", async () => {
    mockApi();
    const user = userEvent.setup();
    const { setActivityMode } = renderActivityPage();

    await fillProjectFields(user);

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: projectName,
      }),
    );

    setActivityMode("hidden");
    setActivityMode("visible");

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("SITE");
      expect(screen.getByLabelText("Название проекта")).toHaveValue(
        projectName,
      );
    });
    expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
      key: "SITE",
      name: projectName,
    });
  });

  it("не восстанавливает черновик после выхода и повторного входа того же пользователя через Activity", async () => {
    mockApi();
    const user = userEvent.setup();
    const { queryClient, setActivityMode } = renderActivityPage();

    await fillProjectFields(user);

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: projectName,
      }),
    );

    setActivityMode("hidden");

    await act(async () => {
      await clearSession(queryClient);
      await storeSessionUser(queryClient, {
        id: creatorId,
        name: creatorName,
        email: "anna@orbital.team",
      });
    });

    setActivityMode("visible");

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("");
      expect(screen.getByLabelText("Название проекта")).toHaveValue("");
    });
    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();
  });

  it("сбрасывает форму, если сессия завершилась при открытой странице", async () => {
    mockApi();
    const user = userEvent.setup();
    const { queryClient } = renderPage();

    await fillProjectFields(user);

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: projectName,
      }),
    );

    await act(async () => {
      await clearSession(queryClient);
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("");
      expect(screen.getByLabelText("Название проекта")).toHaveValue("");
    });
    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();
  });

  it("не восстанавливает черновик после истечения сессии на защищённой странице и повторного входа", async () => {
    mockApi();
    const user = userEvent.setup();
    const { queryClient } = renderPage();

    await fillProjectFields(user);

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: projectName,
      }),
    );

    await act(async () => {
      queryClient.setQueryData(sessionQueryKey, null);
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("");
      expect(screen.getByLabelText("Название проекта")).toHaveValue("");
    });
    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();

    await act(async () => {
      await storeSessionUser(queryClient, {
        id: creatorId,
        name: creatorName,
        email: "anna@orbital.team",
      });
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("");
      expect(screen.getByLabelText("Название проекта")).toHaveValue("");
    });
  });

  it("очищает черновик при пассивном истечении сессии под защищённым AuthGuard", async () => {
    mockApi();
    const user = userEvent.setup();
    const { queryClient } = renderGuardedPage();

    await fillProjectFields(user);

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: projectName,
      }),
    );

    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: sessionQueryKey });
    });

    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(readProjectDraft(creatorId, workspaceId)).toBeUndefined();
    expect(screen.queryByLabelText("Название проекта")).not.toBeInTheDocument();

    await act(async () => {
      await storeSessionUser(queryClient, {
        id: creatorId,
        name: creatorName,
        email: "anna@orbital.team",
      });
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("");
      expect(screen.getByLabelText("Название проекта")).toHaveValue("");
    });
    const draftAfterRelogin = readProjectDraft(creatorId, workspaceId);
    expect(draftAfterRelogin?.key ?? "").toBe("");
    expect(draftAfterRelogin?.name ?? "").toBe("");
  });

  it("сохраняет ранний ввод до определения сессии", async () => {
    mockApi();
    let resolveSession!: () => void;
    const sessionPending = new Promise<void>((resolve) => {
      resolveSession = resolve;
    });
    server.use(
      http.get(`${API_URL}/api/auth/me`, async () => {
        await sessionPending;

        return HttpResponse.json({
          id: creatorId,
          name: creatorName,
          email: "anna@orbital.team",
        });
      }),
    );

    const user = userEvent.setup();
    renderPage();

    await user.type(await screen.findByLabelText("Ключ проекта"), "EARLY");
    expect(screen.getByLabelText("Ключ проекта")).toHaveValue("EARLY");

    await act(async () => {
      resolveSession();
    });

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "EARLY",
      }),
    );
    expect(screen.getByLabelText("Ключ проекта")).toHaveValue("EARLY");
  });

  it("не удаляет более свежий черновик, сохранённый во время создания проекта", async () => {
    mockApi();
    let resolvePost!: () => void;
    const postPending = new Promise<void>((resolve) => {
      resolvePost = resolve;
    });
    server.use(
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects`,
        async () => {
          await postPending;

          return HttpResponse.json(
            {
              id: projectId,
              key: "SITE",
              name: projectName,
              description: "",
              role: "project_admin",
            },
            { status: 201 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    renderPage();

    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    const pendingButton = await screen.findByRole("button", {
      name: SUBMIT_PROJECT_PENDING_LABEL,
    });
    await waitFor(() => expect(pendingButton).toBeDisabled());

    const nameInput = screen.getByLabelText("Название проекта");
    await user.clear(nameInput);
    await user.type(nameInput, "Новое название");

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: "Новое название",
      }),
    );

    await act(async () => {
      resolvePost();
    });

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(CREATE_PROJECT_SUCCESS_MESSAGE),
    );
    expect(push).toHaveBeenCalledWith(ROUTES.workspaceMembers(workspaceId));
    expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
      key: "SITE",
      name: "Новое название",
    });
    expect(screen.getByLabelText("Ключ проекта")).toHaveValue("");
    expect(screen.getByLabelText("Название проекта")).toHaveValue("");
    expect(screen.getByLabelText("Описание")).toHaveValue("");
  });

  it("не применяет успешный ответ устаревшего создания после смены сессии", async () => {
    mockApi();
    let resolvePost!: () => void;
    const postPending = new Promise<void>((resolve) => {
      resolvePost = resolve;
    });
    server.use(
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects`,
        async () => {
          await postPending;

          return HttpResponse.json(
            {
              id: projectId,
              key: "SITE",
              name: projectName,
              description: "",
              role: "project_admin",
            },
            { status: 201 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    const { queryClient } = renderPage();

    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    await screen.findByRole("button", {
      name: SUBMIT_PROJECT_PENDING_LABEL,
    });

    // Смена сессии во время запроса: logout + login тем же пользователем,
    // затем пользователь снова сохранил идентичный черновик.
    await act(async () => {
      await clearSession(queryClient);
      await storeSessionUser(queryClient, {
        id: creatorId,
        name: creatorName,
        email: "anna@orbital.team",
      });
    });
    saveProjectDraft(creatorId, workspaceId, {
      key: "SITE",
      name: projectName,
      description: "",
      members: [],
    });

    await act(async () => {
      resolvePost();
    });

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: projectName,
      }),
    );
    expect(toastSuccess).not.toHaveBeenCalledWith(
      CREATE_PROJECT_SUCCESS_MESSAGE,
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("держит форму занятой, пока список проектов не обновился", async () => {
    let postCount = 0;
    mockApi();
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () => {
        postCount += 1;

        return HttpResponse.json(
          {
            id: projectId,
            key: "SITE",
            name: projectName,
            description: "",
            role: "project_admin",
          },
          { status: 201 },
        );
      }),
    );

    // Обновление списка висит до ручного резолва: до этого форма должна оставаться занятой.
    let resolveProjects!: (projects: Project[]) => void;
    const projectsPending = new Promise<Project[]>((resolve) => {
      resolveProjects = resolve;
    });
    server.use(
      http.get(`${API_URL}/api/workspaces/${workspaceId}/projects`, async () =>
        HttpResponse.json(await projectsPending),
      ),
    );

    const user = userEvent.setup();
    const { queryClient } = renderPage();
    // Инвалидация перезапрашивает только активные запросы, поэтому подписываемся
    // на список проектов, как это делает сайдбар.
    const observer = new QueryObserver(
      queryClient,
      getProjectsControllerFindAllQueryOptions(workspaceId),
    );
    const unsubscribe = observer.subscribe(() => {});

    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    // POST уже прошёл, но список проектов ещё не обновился: форма в pending-состоянии.
    const pendingButton = await screen.findByRole("button", {
      name: SUBMIT_PROJECT_PENDING_LABEL,
    });
    await waitFor(() => expect(pendingButton).toBeDisabled());
    expect(postCount).toBe(1);
    // Повторный клик не создаёт дубль проекта.
    await user.click(pendingButton);
    expect(postCount).toBe(1);

    await act(async () => {
      resolveProjects([]);
    });
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(ROUTES.workspaceMembers(workspaceId)),
    );

    unsubscribe();
  });

  it("создаёт проект с выбранным участником и его ролью", async () => {
    let postedBody: unknown;
    mockApi("owner", [creator, colleague]);
    server.use(
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects`,
        async ({ request }) => {
          postedBody = await request.json();

          return HttpResponse.json(
            {
              id: projectId,
              name: projectName,
              key: "SITE",
              description: "",
              role: "project_admin",
            },
            { status: 201 },
          );
        },
      ),
    );

    const user = userEvent.setup();
    renderPage();

    await fillProjectFields(user);
    await user.click(await screen.findByRole("button", { name: "+ Добавить" }));
    await screen.findByText(colleague.name);

    const memberCheckbox = screen.getByRole("checkbox", {
      name: new RegExp(colleague.name),
    });
    await user.click(memberCheckbox);

    await user.click(
      screen.getByRole("combobox", {
        name: `Роль участника ${colleague.name}`,
      }),
    );
    await user.click(
      await screen.findByRole("option", { name: "Администратор проекта" }),
    );

    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /^Добавить/ }));

    await user.click(await findSubmitButton());

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(CREATE_PROJECT_SUCCESS_MESSAGE),
    );
    const body = postedBody as { members?: unknown };
    expect(body.members).toEqual([
      { userId: colleague.userId, role: "project_admin" },
    ]);
  });

  it("разрешает создание администратору пространства", async () => {
    mockApi("admin");
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () =>
        HttpResponse.json(
          {
            id: projectId,
            name: projectName,
            key: "SITE",
            description: "",
            role: "project_admin",
          },
          { status: 201 },
        ),
      ),
    );

    const user = userEvent.setup();
    renderPage();

    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(CREATE_PROJECT_SUCCESS_MESSAGE),
    );
  });

  it("блокирует «Отмену», пока проект создаётся", async () => {
    mockApi();
    server.use(
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/projects`,
        () => new Promise(() => {}),
      ),
    );

    const user = userEvent.setup();
    renderPage();

    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Отмена" })).toBeDisabled(),
    );
  });

  it("показывает ошибку прав, если сервер ответил 403", async () => {
    mockApi();
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () =>
        HttpResponse.json(
          { statusCode: 403, message: "Forbidden" },
          { status: 403 },
        ),
      ),
    );

    const user = userEvent.setup();
    const { queryClient } = renderPage();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Недостаточно прав для создания проекта",
      ),
    );
    expect(push).not.toHaveBeenCalled();
    // При ошибке список проектов не сбрасываем.
    expect(invalidateSpy).not.toHaveBeenCalled();
    invalidateSpy.mockRestore();
  });

  it("показывает ошибку, если пространство не загрузилось", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/${workspaceId}`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal Server Error" },
          { status: 500 },
        ),
      ),
    );

    renderPage();

    expect(
      await screen.findByLabelText("Название проекта"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Не удалось загрузить пространство: Ошибка сервера, попробуйте позже",
      ),
    );
    // Роль неизвестна, поэтому это не «нет прав».
    expect(toastError).not.toHaveBeenCalledWith(
      "Создавать проекты могут владелец и администратор пространства",
    );
    const submitButton = await screen.findByRole("button", {
      name: /Создать проект/,
    });
    await waitFor(() => expect(submitButton).toBeDisabled());
  });

  it("показывает форму и сообщает toast, если сессия не загрузилась", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal Server Error" },
          { status: 500 },
        ),
      ),
    );

    renderPage();

    expect(
      await screen.findByLabelText("Название проекта"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Не удалось определить пользователя: Ошибка сервера, попробуйте позже",
      ),
    );
  });

  it("сохраняет введённые данные, если фоновое обновление сессии упало", async () => {
    mockApi();
    const { queryClient } = renderPage();
    const user = userEvent.setup();

    await fillProjectFields(user);

    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal Server Error" },
          { status: 500 },
        ),
      ),
    );
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: sessionQueryKey });
    });

    expect(screen.getByLabelText("Название проекта")).toHaveValue(projectName);
    expect(toastError).not.toHaveBeenCalledWith(
      "Не удалось определить пользователя: Ошибка сервера, попробуйте позже",
    );
  });

  // Создателя нельзя исключить, пока пользователь не определён.
  it("не даёт выбрать участников, пока пользователь не определён, и повторяет загрузку сессии", async () => {
    mockApi("owner", [creator, colleague]);
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal Server Error" },
          { status: 500 },
        ),
      ),
    );
    renderPage();
    const user = userEvent.setup();

    const addButton = await screen.findByRole("button", {
      name: "+ Добавить",
    });
    await waitFor(() => expect(addButton).toBeDisabled());
    expect(
      await screen.findByText(
        "Не удалось определить пользователя — выбрать участников пока нельзя.",
      ),
    ).toBeInTheDocument();

    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json({
          id: creatorId,
          name: creatorName,
          email: "anna@orbital.team",
        }),
      ),
    );
    await user.click(screen.getByRole("button", { name: "Повторить" }));

    await waitFor(() => expect(addButton).toBeEnabled());
    await user.click(addButton);

    expect(await screen.findByText(colleague.name)).toBeInTheDocument();
    expect(screen.queryByText(creatorName)).not.toBeInTheDocument();
  });

  it("показывает текст о недоступном создании, если сервер ответил 501", async () => {
    mockApi();
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () =>
        HttpResponse.json(
          { statusCode: 501, message: "Not Implemented" },
          { status: 501 },
        ),
      ),
    );

    renderPage();
    const user = userEvent.setup();
    await fillProjectFields(user);
    await user.click(await findSubmitButton());

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Создание проектов пока недоступно, попробуйте позже",
      ),
    );
  });

  it("связывает ошибку названия с полем через aria-describedby", async () => {
    mockApi();
    renderPage();
    const user = userEvent.setup();

    await user.click(await findSubmitButton());

    const nameInput = await screen.findByLabelText("Название проекта");
    const describedBy = nameInput.getAttribute("aria-describedby");
    expect(describedBy).not.toBeNull();
    expect(nameInput).toHaveAccessibleDescription("Введите название проекта");
  });

  it("повторяет загрузку участников и сохраняет введённые данные", async () => {
    mockApi("owner");
    server.use(
      http.get(`${API_URL}/api/workspaces/${workspaceId}/members`, () =>
        HttpResponse.json({ message: "error" }, { status: 500 }),
      ),
    );

    const user = userEvent.setup();
    renderPage();

    await fillProjectFields(user);
    await user.click(await screen.findByRole("button", { name: "+ Добавить" }));

    const dialog = await screen.findByRole("dialog");
    const retryButton = await within(dialog).findByRole("button", {
      name: MEMBERS_RETRY_LABEL,
    });

    server.use(
      http.get(`${API_URL}/api/workspaces/${workspaceId}/members`, () =>
        HttpResponse.json([creator, colleague]),
      ),
    );
    await user.click(retryButton);

    await within(dialog).findByText(colleague.name);
    expect(screen.getByLabelText("Название проекта")).toHaveValue(projectName);
  });
});
