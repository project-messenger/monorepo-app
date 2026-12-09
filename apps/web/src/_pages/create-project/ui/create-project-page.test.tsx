import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

import { CREATE_PROJECT_SUCCESS_MESSAGE } from "../model/use-create-project-form";
import { CreateProjectPage } from "./create-project-page";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back: vi.fn() }),
  usePathname: () => "/",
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

function mockApi(role: "owner" | "member" = "owner") {
  server.use(
    http.get(`${API_URL}/api/auth/me`, () =>
      HttpResponse.json({
        id: "6f1c1c3e-0000-4000-8000-000000000002",
        name: "Анна Смирнова",
        email: "anna@orbital.team",
      }),
    ),
    http.get(`${API_URL}/api/workspaces/${workspaceId}`, () =>
      HttpResponse.json({ id: workspaceId, name: "Orbital", role }),
    ),
    http.get(`${API_URL}/api/workspaces/${workspaceId}/members`, () =>
      HttpResponse.json([]),
    ),
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <CreateProjectPage workspaceId={workspaceId} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  push.mockClear();
  toastSuccess.mockClear();
  toastError.mockClear();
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
    mockApi("member");
    renderPage();

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Создавать проекты могут владелец и администратор пространства",
      ),
    );
    expect(
      await screen.findByRole("button", { name: /Создать проект/ }),
    ).toBeInTheDocument();
  });

  it("не отправляет форму с пустым названием", async () => {
    let posted = false;
    mockApi();
    server.use(
      http.post(`${API_URL}/api/workspaces/${workspaceId}/projects`, () => {
        posted = true;

        return HttpResponse.json(
          { id: projectId, name: "", description: "", role: "project_admin" },
          { status: 201 },
        );
      }),
    );

    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: /Создать проект/ }),
    );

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

    await user.type(
      await screen.findByLabelText("Название проекта"),
      projectName,
    );
    await user.click(screen.getByRole("button", { name: /Создать проект/ }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(CREATE_PROJECT_SUCCESS_MESSAGE),
    );
    const body = postedBody as { name?: string } | null;
    expect(body).toMatchObject({ name: projectName });
    expect(push).toHaveBeenCalledWith(ROUTES.workspaceMembers(workspaceId));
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
    renderPage();

    await user.type(
      await screen.findByLabelText("Название проекта"),
      projectName,
    );
    await user.click(screen.getByRole("button", { name: /Создать проект/ }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Недостаточно прав для создания проекта",
      ),
    );
    expect(push).not.toHaveBeenCalled();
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

  it("сохраняет форму, если фоновое обновление сессии упало", async () => {
    mockApi();
    renderPage();

    expect(
      await screen.findByLabelText("Название проекта"),
    ).toBeInTheDocument();

    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal Server Error" },
          { status: 500 },
        ),
      ),
    );
    await screen.findByLabelText("Название проекта");
    expect(
      screen.queryByText("Не удалось определить пользователя"),
    ).not.toBeInTheDocument();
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
    await user.type(
      await screen.findByLabelText("Название проекта"),
      projectName,
    );
    await user.click(screen.getByRole("button", { name: /Создать проект/ }));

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

    await user.click(
      await screen.findByRole("button", { name: /Создать проект/ }),
    );

    const nameInput = await screen.findByLabelText("Название проекта");
    const describedBy = nameInput.getAttribute("aria-describedby");
    expect(describedBy).not.toBeNull();
    expect(nameInput).toHaveAccessibleDescription("Введите название проекта");
  });
});
