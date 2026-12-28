import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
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
import { sessionQueryKey, type User } from "@/shared/api";
import { API_URL } from "@/shared/config";
import { createWorkspaceRequestNameMax } from "@/shared/api/generated/model";

import { CreateWorkspaceForm } from "./create-workspace-form";

const invitationsUrl = `${API_URL}/api/invitations`;
const createWorkspaceUrl = `${API_URL}/api/workspaces`;
const meUrl = `${API_URL}/api/auth/me`;
const workspaceResponse = {
  id: "83b48883-c76f-4378-b753-4bcde55be25d",
  name: "Orbital",
  role: "owner",
};

const push = vi.fn();
const replace = vi.fn();
let searchParams = new URLSearchParams();

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => "/create-workspace",
  useSearchParams: () => searchParams,
}));

import { toast } from "sonner";

function renderForm(
  invitationsHandler: () => Response = () => HttpResponse.json([]),
  options?: { withGuard?: boolean },
) {
  server.use(http.get(invitationsUrl, invitationsHandler));
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60 * 1000 } },
  });
  if (options?.withGuard === true) {
    queryClient.setQueryData(sessionQueryKey, {
      id: "6f1c1c3e-0000-4000-8000-000000000000",
      email: "you@company.ru",
      name: "Иван",
    });
  }
  const content =
    options?.withGuard === true ? (
      <AuthProvider>
        <AuthGuard mode="protected">
          <CreateWorkspaceForm />
        </AuthGuard>
      </AuthProvider>
    ) : (
      <CreateWorkspaceForm />
    );

  render(
    <QueryClientProvider client={queryClient}>{content}</QueryClientProvider>,
  );

  return queryClient;
}

async function fillWorkspaceName(name = "Orbital") {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Название пространства"), name);
  return user;
}

describe("CreateWorkspaceForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParams = new URLSearchParams();
    window.sessionStorage.clear();
  });

  it("не отправляет пустое название и показывает ошибку поля", async () => {
    let requestWasSent = false;
    server.use(
      http.post(createWorkspaceUrl, () => {
        requestWasSent = true;
        return HttpResponse.json(workspaceResponse, { status: 201 });
      }),
    );
    renderForm();

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Создать пространство" }));

    expect(
      await screen.findByRole("textbox", {
        name: "Название пространства",
        description: "Введите название пространства.",
      }),
    ).toHaveAttribute("aria-invalid", "true");
    expect(requestWasSent).toBe(false);
  });

  it("показывает переход на главную как ссылку", () => {
    renderForm();

    expect(
      screen.getByRole("link", { name: "Пропустить создание" }),
    ).toHaveAttribute("href", "/overview");
  });

  it("показывает ошибку загрузки приглашений и позволяет повторить запрос", async () => {
    let requestCount = 0;
    renderForm(() => {
      requestCount += 1;

      if (requestCount === 1) {
        return HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        );
      }

      return HttpResponse.json([
        {
          id: "301c47e1-9ae8-4dc7-b833-48bcd8d7f63b",
          workspace: {
            id: "83b48883-c76f-4378-b753-4bcde55be25d",
            name: "Orbital",
          },
          role: "member",
          createdAt: "2026-11-18T10:30:00.000Z",
        },
      ]);
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось загрузить приглашения",
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(
      await screen.findByText("Посмотреть приглашения"),
    ).toBeInTheDocument();
    expect(requestCount).toBe(2);
  });

  it("отправляет очищенное от пробелов название и показывает успех", async () => {
    let requestBody: unknown;
    server.use(
      http.post(createWorkspaceUrl, async ({ request }) => {
        requestBody = await request.json();
        return HttpResponse.json(workspaceResponse, { status: 201 });
      }),
    );
    renderForm();
    const user = await fillWorkspaceName("  Orbital  ");

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );

    await waitFor(() => {
      expect(requestBody).toEqual({ name: "Orbital" });
      expect(toast.success).toHaveBeenCalledWith(
        "Пространство «Orbital» создано",
      );
      expect(screen.getByLabelText("Название пространства")).toHaveValue("");
    });
  });

  it("принимает название длиной 100 символов", async () => {
    let requestBody: { name: string } | undefined;
    server.use(
      http.post(createWorkspaceUrl, async ({ request }) => {
        requestBody = (await request.json()) as { name: string };
        return HttpResponse.json(workspaceResponse, { status: 201 });
      }),
    );
    renderForm();
    const user = await fillWorkspaceName(
      "a".repeat(createWorkspaceRequestNameMax),
    );

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );

    await waitFor(() => {
      expect(requestBody?.name).toHaveLength(createWorkspaceRequestNameMax);
      expect(toast.success).toHaveBeenCalledWith(
        `Пространство «${workspaceResponse.name}» создано`,
      );
    });
  });

  it("не отправляет название длиннее 100 символов и отключает кнопку", async () => {
    let requestWasSent = false;
    server.use(
      http.post(createWorkspaceUrl, () => {
        requestWasSent = true;
        return HttpResponse.json(workspaceResponse, { status: 201 });
      }),
    );
    renderForm();
    await fillWorkspaceName("a".repeat(createWorkspaceRequestNameMax + 1));

    expect(
      await screen.findByText(
        `Название пространства должно быть не длиннее ${createWorkspaceRequestNameMax} символов.`,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Создать пространство" }),
    ).toBeDisabled();
    expect(requestWasSent).toBe(false);
  });

  it("показывает состояние отправки, пока ждёт ответ API", async () => {
    let releaseResponse!: () => void;
    let notifyRequestStarted!: () => void;
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    const requestStarted = new Promise<void>((resolve) => {
      notifyRequestStarted = resolve;
    });
    server.use(
      http.post(createWorkspaceUrl, async () => {
        notifyRequestStarted();
        await responseGate;
        return HttpResponse.json(workspaceResponse, { status: 201 });
      }),
    );
    renderForm();
    const user = await fillWorkspaceName();

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );
    await requestStarted;

    const submitButton = screen.getByRole("button", {
      name: "Создаём пространство…",
    });
    expect(submitButton).toBeDisabled();
    expect(
      submitButton.querySelector('[data-icon="inline-start"]'),
    ).toBeInTheDocument();

    releaseResponse();

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Пространство «Orbital» создано",
      );
      expect(push).toHaveBeenCalledWith(`/${workspaceResponse.id}/members`);
    });
  });

  it("объясняет, что для создания пространства нужна сессия", async () => {
    server.use(
      http.post(createWorkspaceUrl, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );
    searchParams = new URLSearchParams({ source: "sidebar" });
    renderForm(() => HttpResponse.json([]), { withGuard: true });
    const user = await fillWorkspaceName();

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Войдите в аккаунт, чтобы создать пространство.",
      );
      expect(push).not.toHaveBeenCalled();
      expect(replace).toHaveBeenCalledWith(
        "/login?returnTo=%2Fcreate-workspace%3Fsource%3Dsidebar",
      );
    });
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("сохраняет введённое название при фоновой ошибке проверки сессии", async () => {
    const queryClient = renderForm(() => HttpResponse.json([]), {
      withGuard: true,
    });
    await fillWorkspaceName("Черновик пространства");
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: sessionQueryKey });
    });

    expect(
      screen.getByRole("textbox", { name: "Название пространства" }),
    ).toHaveValue("Черновик пространства");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("показывает общее сообщение при ошибке API", async () => {
    server.use(
      http.post(createWorkspaceUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );
    renderForm();
    const user = await fillWorkspaceName();

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Не удалось создать пространство. Попробуйте ещё раз.",
      );
      expect(push).not.toHaveBeenCalled();
    });
  });

  it("ответ 401 по старой сессии не очищает новую сессию", async () => {
    let notifyRequestStarted!: () => void;
    let releaseResponse!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      notifyRequestStarted = resolve;
    });
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    server.use(
      http.post(createWorkspaceUrl, async () => {
        notifyRequestStarted();
        await responseGate;
        return HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        );
      }),
    );
    const queryClient = renderForm();
    const oldSessionUser: User = {
      id: "6f1c1c3e-0000-4000-8000-00000000000a",
      email: "old@company.ru",
      name: "Старый пользователь",
    };
    await act(async () => {
      await storeSessionUser(queryClient, oldSessionUser);
    });
    const user = await fillWorkspaceName();

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );
    await requestStarted;

    // Пока запрос в полёте, пользователь вошёл заново: сессия сменилась.
    const newSessionUser: User = {
      id: "6f1c1c3e-0000-4000-8000-00000000000b",
      email: "new@company.ru",
      name: "Новый пользователь",
    };
    await act(async () => {
      await storeSessionUser(queryClient, newSessionUser);
    });
    releaseResponse();

    // Дожидаемся, пока отправка завершится (кнопка снова активна),
    // и только потом проверяем, что 401 не сработал.
    await screen.findByRole("button", { name: "Создать пространство" });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Создать пространство" }),
      ).toBeEnabled();
    });

    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(newSessionUser);
  });

  it("ответ 401 по старой сессии не очищает новую сессию того же пользователя", async () => {
    let notifyRequestStarted!: () => void;
    let releaseResponse!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      notifyRequestStarted = resolve;
    });
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    server.use(
      http.post(createWorkspaceUrl, async () => {
        notifyRequestStarted();
        await responseGate;
        return HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        );
      }),
    );
    const queryClient = renderForm();
    const sameUser: User = {
      id: "6f1c1c3e-0000-4000-8000-00000000000c",
      email: "same@company.ru",
      name: "Один и тот же пользователь",
    };
    await act(async () => {
      await storeSessionUser(queryClient, sameUser);
    });
    const user = await fillWorkspaceName();

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );
    await requestStarted;

    // Пока запрос в полёте, пользователь вышел и вошёл заново тем же
    // пользователем, а в хранилище появился новый черновик.
    const draftKey = `create-project-draft:${sameUser.id}:${workspaceResponse.id}`;
    const newerDraft = JSON.stringify({
      key: "NEW",
      name: "Новый черновик",
      description: "Описание нового черновика",
      members: [],
    });
    await act(async () => {
      await clearSession(queryClient);
      await storeSessionUser(queryClient, sameUser);
      window.sessionStorage.setItem(draftKey, newerDraft);
    });
    releaseResponse();

    // Дожидаемся, пока отправка завершится (кнопка снова активна),
    // и только потом проверяем, что 401 не сработал.
    await screen.findByRole("button", { name: "Создать пространство" });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Создать пространство" }),
      ).toBeEnabled();
    });

    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(sameUser);
    expect(window.sessionStorage.getItem(draftKey)).toEqual(newerDraft);
  });

  it("не применяет успешный ответ создания пространства после перезапуска сессии тем же пользователем", async () => {
    let notifyRequestStarted!: () => void;
    let releaseResponse!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      notifyRequestStarted = resolve;
    });
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    server.use(
      http.post(createWorkspaceUrl, async () => {
        notifyRequestStarted();
        await responseGate;
        return HttpResponse.json(workspaceResponse, { status: 201 });
      }),
    );
    const queryClient = renderForm();
    const invalidateQueriesSpy = vi.spyOn(queryClient, "invalidateQueries");
    const sameUser: User = {
      id: "6f1c1c3e-0000-4000-8000-00000000000f",
      email: "same@company.ru",
      name: "Один и тот же пользователь",
    };
    await act(async () => {
      await storeSessionUser(queryClient, sameUser);
    });
    const user = await fillWorkspaceName();

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );
    await requestStarted;

    // Пока запрос в полёте, пользователь вышел и вошёл заново тем же
    // пользователем: версия сессии изменилась, хотя userId тот же.
    await act(async () => {
      await clearSession(queryClient);
      await storeSessionUser(queryClient, sameUser);
    });
    releaseResponse();

    // Дожидаемся, пока отправка завершится (кнопка снова активна),
    // и только потом проверяем, что успешный ответ не применён.
    await screen.findByRole("button", { name: "Создать пространство" });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Создать пространство" }),
      ).toBeEnabled();
    });

    expect(screen.getByLabelText("Название пространства")).toHaveValue(
      "Orbital",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(invalidateQueriesSpy).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(sameUser);
  });

  it("ответ 401 по старой сессии не очищает кэш сессии другого пользователя без смены версии", async () => {
    let notifyRequestStarted!: () => void;
    let releaseResponse!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      notifyRequestStarted = resolve;
    });
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    server.use(
      http.post(createWorkspaceUrl, async () => {
        notifyRequestStarted();
        await responseGate;
        return HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        );
      }),
    );
    const queryClient = renderForm();
    const oldSessionUser: User = {
      id: "6f1c1c3e-0000-4000-8000-00000000000d",
      email: "old@company.ru",
      name: "Старый пользователь",
    };
    await act(async () => {
      await storeSessionUser(queryClient, oldSessionUser);
    });
    const user = await fillWorkspaceName();

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );
    await requestStarted;

    // Пока запрос в полёте, кэш сессии заменили на другого пользователя
    // без смены версии (как при входе в другой вкладке или обновлении /me).
    const newSessionUser: User = {
      id: "6f1c1c3e-0000-4000-8000-00000000000e",
      email: "new@company.ru",
      name: "Новый пользователь",
    };
    await act(async () => {
      queryClient.setQueryData(sessionQueryKey, newSessionUser);
    });
    releaseResponse();

    // Дожидаемся, пока отправка завершится (кнопка снова активна),
    // и только потом проверяем, что 401 не сработал.
    await screen.findByRole("button", { name: "Создать пространство" });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Создать пространство" }),
      ).toBeEnabled();
    });

    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(newSessionUser);
  });

  it("не применяет успешный ответ создания пространства, если без смены версии сессии сменился пользователь", async () => {
    let notifyRequestStarted!: () => void;
    let releaseResponse!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      notifyRequestStarted = resolve;
    });
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    server.use(
      http.post(createWorkspaceUrl, async () => {
        notifyRequestStarted();
        await responseGate;
        return HttpResponse.json(workspaceResponse, { status: 201 });
      }),
    );
    const queryClient = renderForm();
    const invalidateQueriesSpy = vi.spyOn(queryClient, "invalidateQueries");
    const oldSessionUser: User = {
      id: "6f1c1c3e-0000-4000-8000-000000000010",
      email: "old@company.ru",
      name: "Старый пользователь",
    };
    await act(async () => {
      await storeSessionUser(queryClient, oldSessionUser);
    });
    const user = await fillWorkspaceName();

    await user.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );
    await requestStarted;

    // Пока запрос в полёте, кэш сессии заменили на другого пользователя
    // без смены версии (как при входе в другой вкладке или обновлении /me).
    const otherUser: User = {
      id: "6f1c1c3e-0000-4000-8000-000000000011",
      email: "other@company.ru",
      name: "Другой пользователь",
    };
    await act(async () => {
      queryClient.setQueryData(sessionQueryKey, otherUser);
    });
    releaseResponse();

    // Дожидаемся, пока отправка завершится (кнопка снова активна),
    // и только потом проверяем, что успешный ответ не применён.
    await screen.findByRole("button", { name: "Создать пространство" });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Создать пространство" }),
      ).toBeEnabled();
    });

    expect(screen.getByLabelText("Название пространства")).toHaveValue(
      "Orbital",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(invalidateQueriesSpy).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(otherUser);
  });
});
