import { Activity } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SendMessagePayload } from "@app/shared";

import { useDirectMessageDraftStore } from "@/entities/conversation";
import {
  AuthGuard,
  AuthProvider,
  clearSession,
  rateLimitedErrorMessage,
  storeSessionUser,
} from "@/features/auth";
import { sessionQueryKey } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { NewPasswordForm } from "./new-password-form";

const { routerReplace, toastError, toastSuccess } = vi.hoisted(() => ({
  routerReplace: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace }),
  usePathname: () => "/reset-password",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

const resetPasswordUrl = `${API_URL}/api/auth/reset-password`;
const meUrl = `${API_URL}/api/auth/me`;

afterEach(() => {
  vi.clearAllMocks();
  useDirectMessageDraftStore.setState({
    userId: null,
    drafts: {},
    pendingMessages: {},
    sendStates: {},
    isInitialized: false,
  });
  useDirectMessageDraftStore.persist.clearStorage();
});

function renderForm(
  token = "test-token",
  queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  }),
  sessionHandler = http.get(meUrl, () =>
    HttpResponse.json(
      { statusCode: 401, message: "Unauthorized" },
      { status: 401 },
    ),
  ),
) {
  server.use(sessionHandler);
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <NewPasswordForm token={token} />
        </AuthProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("NewPasswordForm", () => {
  it("shows a required-field error", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByText("Введите пароль")).toBeInTheDocument();
    expect(screen.getByLabelText("Новый пароль")).toHaveAccessibleDescription(
      "Введите пароль",
    );
  });

  it("applies the registration minimum length to a new password", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Новый пароль"), "short");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(
      await screen.findByText("Пароль: минимум 8 симв."),
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Новый пароль"));
    await user.type(screen.getByLabelText("Новый пароль"), "password1");
    expect(
      screen.queryByText("Пароль: минимум 8 симв."),
    ).not.toBeInTheDocument();
  });

  it("submits the token from the URL together with the password", async () => {
    const user = userEvent.setup();
    const requestBody = vi.fn();
    server.use(
      http.post(resetPasswordUrl, async ({ request }) => {
        requestBody(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    queryClient.setQueryData(sessionQueryKey, {
      id: "user-1",
      email: "user@example.com",
      name: "User",
    });
    queryClient.setQueryData(["private-projects"], ["private-project"]);
    renderForm("token-from-email-link", queryClient);

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    await vi.waitFor(() =>
      expect(requestBody).toHaveBeenCalledWith({
        token: "token-from-email-link",
        password: "newpassword1",
      }),
    );
    await vi.waitFor(() =>
      expect(routerReplace).toHaveBeenCalledWith("/login"),
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      "Пароль изменён. Войдите с новым паролем.",
      { duration: 5000, closeButton: true },
    );
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(queryClient.getQueryData(["private-projects"])).toBeUndefined();
  });

  it("keeps another active account session and offers to return to the app", async () => {
    const user = userEvent.setup();
    const activeSessionUser = {
      id: "user-2",
      email: "another@example.com",
      name: "Another User",
    };
    server.use(
      http.post(
        resetPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    queryClient.setQueryData(sessionQueryKey, activeSessionUser);
    queryClient.setQueryData(["private-projects"], ["private-project"]);
    renderForm(
      "account-a-reset-token",
      queryClient,
      http.get(meUrl, () => HttpResponse.json(activeSessionUser)),
    );

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Пароль для аккаунта из письма изменён. Текущая сессия осталась активной.",
    );
    expect(
      screen.getByRole("button", { name: "Вернуться в приложение" }),
    ).toHaveAttribute("href", "/overview");
    expect(routerReplace).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(
      activeSessionUser,
    );
    expect(queryClient.getQueryData(["private-projects"])).toEqual([
      "private-project",
    ]);
  });

  it("resets the completion state when the reset token changes", async () => {
    const user = userEvent.setup();
    const sessionUser = {
      id: "user-1",
      email: "user@example.com",
      name: "User",
    };
    server.use(
      http.post(
        resetPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.get(meUrl, () => HttpResponse.json(sessionUser)),
    );
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    queryClient.setQueryData(sessionQueryKey, sessionUser);
    const tree = (token: string) => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <NewPasswordForm token={token} />
        </AuthProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(tree("token-a"));

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Пароль для аккаунта из письма изменён. Текущая сессия осталась активной.",
    );

    rerender(tree("token-b"));

    expect(await screen.findByLabelText("Новый пароль")).toHaveValue("");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Сохранить пароль" }),
    ).toBeInTheDocument();
  });

  it("clears the previous user's private cache when /me returns another user", async () => {
    const user = userEvent.setup();
    const previousSessionUser = {
      id: "user-1",
      email: "anna@example.com",
      name: "Anna",
    };
    const currentSessionUser = {
      id: "user-2",
      email: "ivan@example.com",
      name: "Ivan",
    };
    const privateProjects = ["anna-project"];
    server.use(
      http.post(
        resetPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    queryClient.setQueryData(sessionQueryKey, previousSessionUser);
    queryClient.setQueryData(["private-projects"], privateProjects);
    renderForm(
      "account-a-reset-token",
      queryClient,
      http.get(meUrl, () => HttpResponse.json(currentSessionUser)),
    );

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Пароль для аккаунта из письма изменён. Текущая сессия осталась активной.",
    );
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(
      currentSessionUser,
    );
    expect(queryClient.getQueryData(["private-projects"])).toBeUndefined();
    expect(routerReplace).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("rechecks the session and explains an unknown result after a lost reset response", async () => {
    const user = userEvent.setup();
    const sessionUser = {
      id: "user-1",
      email: "user@example.com",
      name: "User",
    };
    const privateProjects = ["project-1"];
    const sessionCheck = vi.fn();
    server.use(http.post(resetPasswordUrl, () => HttpResponse.error()));
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    queryClient.setQueryData(sessionQueryKey, sessionUser);
    queryClient.setQueryData(["private-projects"], privateProjects);
    renderForm(
      "account-reset-token",
      queryClient,
      http.get(meUrl, () => {
        sessionCheck();
        return HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        );
      }),
    );

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Не удалось подтвердить результат смены пароля. Попробуйте войти с новым паролем.",
    );
    await vi.waitFor(() => expect(sessionCheck).toHaveBeenCalledOnce());
    expect(
      screen.getByRole("link", { name: "Вернуться ко входу" }),
    ).toHaveAttribute("href", "/login");
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(queryClient.getQueryData(["private-projects"])).toBeUndefined();
    expect(toastError).not.toHaveBeenCalled();
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it("does not claim password reset success when both requests fail", async () => {
    const user = userEvent.setup();

    server.use(
      http.post(
        resetPasswordUrl,
        () => new HttpResponse(null, { status: 502 }),
      ),
    );

    renderForm(
      "test-token",
      new QueryClient(),
      http.get(meUrl, () => new HttpResponse(null, { status: 500 })),
    );

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");

    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Не удалось подтвердить результат смены пароля",
    );
  });

  it("обрабатывает успешный сброс пароля после завершения сессии", async () => {
    const user = userEvent.setup();
    const requestStarted = Promise.withResolvers<void>();
    const responseReady = Promise.withResolvers<void>();

    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });

    queryClient.setQueryData(sessionQueryKey, {
      id: "user-1",
      email: "user@example.com",
      name: "User",
    });

    server.use(
      http.post(resetPasswordUrl, async () => {
        requestStarted.resolve();
        await responseReady.promise;

        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderForm("test-token", queryClient);

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");

    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    await requestStarted.promise;

    // Имитируем завершение сессии механизмом WebSocket
    // до получения ответа на запрос сброса пароля.
    expect(await clearSession(queryClient)).toBe(true);

    responseReady.resolve();

    await vi.waitFor(() =>
      expect(routerReplace).toHaveBeenCalledWith("/login"),
    );

    expect(toastSuccess).toHaveBeenCalled();
  });

  it("offers an explicit login action when the session check fails", async () => {
    const user = userEvent.setup();
    const sessionUser = {
      id: "user-1",
      email: "user@example.com",
      name: "User",
    };
    const privateProjects = ["project-1", "project-2"];
    const sessionCheck = vi.fn();
    const conversationId = "conversation-1";
    const pendingPayload: SendMessagePayload = {
      conversationId,
      clientId: "client-1",
      text: "Сообщение в отправке",
    };
    server.use(
      http.post(
        resetPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    queryClient.setQueryData(sessionQueryKey, sessionUser);
    queryClient.setQueryData(["private-projects"], privateProjects);
    useDirectMessageDraftStore.getState().setUser(sessionUser.id);
    useDirectMessageDraftStore
      .getState()
      .setDraft(sessionUser.id, conversationId, "Черновик сообщения");
    useDirectMessageDraftStore
      .getState()
      .startSend(sessionUser.id, pendingPayload);
    renderForm(
      "account-reset-token",
      queryClient,
      http.get(meUrl, () => {
        sessionCheck();
        return HttpResponse.json(
          { message: "Internal error" },
          { status: 500 },
        );
      }),
    );

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Пароль изменён. Продолжите в приложение или войдите снова.",
    );
    await vi.waitFor(() => expect(sessionCheck).toHaveBeenCalledOnce());
    expect(
      screen.getByRole("button", { name: "Вернуться в приложение" }),
    ).toHaveAttribute("href", "/overview");
    expect(
      screen.getByRole("link", { name: "Вернуться ко входу" }),
    ).toHaveAttribute("href", "/login");
    expect(routerReplace).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(sessionUser);
    expect(queryClient.getQueryData(["private-projects"])).toEqual(
      privateProjects,
    );
    expect(useDirectMessageDraftStore.getState()).toMatchObject({
      userId: sessionUser.id,
      drafts: { [conversationId]: "Черновик сообщения" },
      pendingMessages: {
        [conversationId]: { payload: pendingPayload },
      },
      sendStates: { [conversationId]: { status: "sending" } },
    });
  });

  it("does not render cached private data behind the protected guard after the session check fails", async () => {
    const user = userEvent.setup();
    const sessionUser = {
      id: "user-1",
      email: "user@example.com",
      name: "User",
    };
    const privateProjects = ["project-1", "project-2"];
    const sessionCheck = vi.fn();
    let sessionCheckFails = true;
    server.use(
      http.post(
        resetPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.get(meUrl, () => {
        sessionCheck();
        if (!sessionCheckFails) return HttpResponse.json(sessionUser);
        return HttpResponse.json(
          { message: "Internal error" },
          { status: 500 },
        );
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false, staleTime: Infinity },
      },
    });
    queryClient.setQueryData(sessionQueryKey, sessionUser);
    queryClient.setQueryData(["private-projects"], privateProjects);

    const renderRoute = (route: "reset" | "protected") => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          {route === "reset" ? (
            <NewPasswordForm token="account-reset-token" />
          ) : (
            <AuthGuard mode="protected">
              <p>
                {queryClient
                  .getQueryData<string[]>(["private-projects"])
                  ?.join(", ")}
              </p>
            </AuthGuard>
          )}
        </AuthProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(renderRoute("reset"));

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Пароль изменён. Продолжите в приложение или войдите снова.",
    );
    await vi.waitFor(() => expect(sessionCheck).toHaveBeenCalledOnce());

    rerender(renderRoute("protected"));

    expect(screen.queryByText("project-1, project-2")).not.toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось проверить сессию. Попробуйте ещё раз.",
    );
    expect(routerReplace).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(sessionUser);
    expect(queryClient.getQueryData(["private-projects"])).toEqual(
      privateProjects,
    );

    sessionCheckFails = false;
    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(await screen.findByText("project-1, project-2")).toBeInTheDocument();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(sessionUser);
    expect(queryClient.getQueryData(["private-projects"])).toEqual(
      privateProjects,
    );
  });

  it("disables the password field and submit button while the request is pending", async () => {
    const user = userEvent.setup();
    let releaseRequest: () => void = () => {};
    const requestGate = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });
    server.use(
      http.post(resetPasswordUrl, async () => {
        await requestGate;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderForm();

    const passwordInput = screen.getByLabelText("Новый пароль");
    await user.type(passwordInput, "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    const pendingButton = await screen.findByRole("button", {
      name: "Сохраняем…",
    });
    expect(passwordInput).toBeDisabled();
    expect(pendingButton).toBeDisabled();

    releaseRequest();
    await vi.waitFor(() =>
      expect(routerReplace).toHaveBeenCalledWith("/login"),
    );
  });

  it("keeps the form disabled while the session is rechecked", async () => {
    const user = userEvent.setup();
    let releaseSessionCheck: () => void = () => {};
    const sessionCheckGate = new Promise<void>((resolve) => {
      releaseSessionCheck = resolve;
    });
    const sessionCheckStarted = vi.fn();
    server.use(
      http.post(
        resetPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    queryClient.setQueryData(sessionQueryKey, {
      id: "user-1",
      email: "user@example.com",
      name: "User",
    });
    renderForm(
      "test-token",
      queryClient,
      http.get(meUrl, async () => {
        sessionCheckStarted();
        await sessionCheckGate;
        return HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        );
      }),
    );

    const passwordInput = screen.getByLabelText("Новый пароль");
    await user.type(passwordInput, "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    await vi.waitFor(() => expect(sessionCheckStarted).toHaveBeenCalledOnce());
    expect(passwordInput).toBeDisabled();
    expect(screen.getByRole("button", { name: "Сохраняем…" })).toBeDisabled();

    releaseSessionCheck();
    await vi.waitFor(() =>
      expect(routerReplace).toHaveBeenCalledWith("/login"),
    );
  });

  it("cancels the pre-reset session request before checking the new session", async () => {
    const user = userEvent.setup();
    let releaseOldSessionRequest: () => void = () => {};
    let markOldResponseReturned: () => void = () => {};
    const oldSessionGate = new Promise<void>((resolve) => {
      releaseOldSessionRequest = resolve;
    });
    const oldResponseReturned = new Promise<void>((resolve) => {
      markOldResponseReturned = resolve;
    });
    let sessionRequestCount = 0;
    const oldSessionUser = {
      id: "user-1",
      email: "user@example.com",
      name: "User",
    };
    server.use(
      http.post(
        resetPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    renderForm(
      "test-token",
      queryClient,
      http.get(meUrl, async () => {
        sessionRequestCount += 1;
        if (sessionRequestCount === 1) {
          await oldSessionGate;
          markOldResponseReturned();
          return HttpResponse.json(oldSessionUser);
        }
        return HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        );
      }),
    );

    await vi.waitFor(() => expect(sessionRequestCount).toBe(1));
    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    await vi.waitFor(() => expect(sessionRequestCount).toBe(2));
    await vi.waitFor(() =>
      expect(routerReplace).toHaveBeenCalledWith("/login"),
    );
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();

    releaseOldSessionRequest();
    await oldResponseReturned;
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
  });

  it.each(["success", "invalid reset token"] as const)(
    "ignores a late %s response after the page is left",
    async (responseType) => {
      const user = userEvent.setup();
      let releaseRequest: () => void = () => {};
      let markResponseSent: () => void = () => {};
      const requestGate = new Promise<void>((resolve) => {
        releaseRequest = resolve;
      });
      const responseSent = new Promise<void>((resolve) => {
        markResponseSent = resolve;
      });
      const requestStarted = vi.fn();
      let sessionRequestCount = 0;
      const previousSession = {
        id: "user-before-reset",
        email: "before@example.com",
        name: "Before Reset",
      };
      const newSession = {
        id: "user-after-login",
        email: "after@example.com",
        name: "After Login",
      };
      const newConversationId = "new-user-conversation";
      const newUserPendingPayload: SendMessagePayload = {
        conversationId: newConversationId,
        clientId: "new-user-client-message",
        text: "Черновик пользователя B",
      };
      server.use(
        http.post(resetPasswordUrl, async () => {
          requestStarted();
          await requestGate;
          markResponseSent();
          return responseType === "success"
            ? new HttpResponse(null, { status: 204 })
            : HttpResponse.json(
                {
                  statusCode: 400,
                  errorCode: "invalid_reset_token",
                  message: "Internal reset token details",
                },
                { status: 400 },
              );
        }),
        http.get(meUrl, () => {
          sessionRequestCount += 1;
          if (sessionRequestCount === 1) {
            return HttpResponse.json(previousSession);
          }
          return HttpResponse.json(newSession);
        }),
      );

      const queryClient = new QueryClient({
        defaultOptions: { mutations: { retry: false } },
      });
      queryClient.setQueryData(["private-projects"], ["private-project"]);
      const tree = (mode: "visible" | "hidden") => (
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <Activity mode={mode}>
              <NewPasswordForm token="test-token" />
            </Activity>
          </AuthProvider>
        </QueryClientProvider>
      );

      const { rerender } = render(tree("visible"));
      await vi.waitFor(() =>
        expect(queryClient.getQueryData(sessionQueryKey)).toEqual(
          previousSession,
        ),
      );
      expect(sessionRequestCount).toBe(1);
      await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
      await user.click(
        screen.getByRole("button", { name: "Сохранить пароль" }),
      );
      await vi.waitFor(() => expect(requestStarted).toHaveBeenCalledOnce());

      rerender(tree("hidden"));
      // Simulate a completed login while the old reset request is pending.
      // The late reset result must not recheck or clear the newer session.
      await storeSessionUser(queryClient, newSession);
      useDirectMessageDraftStore
        .getState()
        .setDraft(newSession.id, newConversationId, "Черновик пользователя B");
      useDirectMessageDraftStore
        .getState()
        .startSend(newSession.id, newUserPendingPayload);
      queryClient.setQueryData(["private-projects"], ["new-user-project"]);
      releaseRequest();
      await responseSent;
      await vi.waitFor(() => expect(queryClient.isMutating()).toBe(0));
      rerender(tree("visible"));
      await vi.waitFor(() =>
        expect(screen.getByLabelText("Новый пароль")).toHaveValue(""),
      );

      expect(routerReplace).not.toHaveBeenCalled();
      expect(toastSuccess).not.toHaveBeenCalled();
      expect(toastError).not.toHaveBeenCalled();
      expect(useDirectMessageDraftStore.getState()).toMatchObject({
        userId: newSession.id,
        drafts: { [newConversationId]: "Черновик пользователя B" },
        pendingMessages: {
          [newConversationId]: { payload: newUserPendingPayload },
        },
        sendStates: { [newConversationId]: { status: "sending" } },
      });
      if (responseType === "success") {
        expect(sessionRequestCount).toBe(1);
        expect(queryClient.getQueryData(sessionQueryKey)).toEqual(newSession);
        expect(queryClient.getQueryData(["private-projects"])).toEqual([
          "new-user-project",
        ]);
      } else {
        expect(sessionRequestCount).toBe(1);
        expect(queryClient.getQueryData(sessionQueryKey)).toEqual(newSession);
        expect(queryClient.getQueryData(["private-projects"])).toEqual([
          "new-user-project",
        ]);
      }
    },
  );

  it("clears the new password when restored from a hidden Activity", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const tree = (mode: "visible" | "hidden") => (
      <QueryClientProvider client={queryClient}>
        <Activity mode={mode}>
          <NewPasswordForm token="test-token" />
        </Activity>
      </QueryClientProvider>
    );

    const { rerender } = render(tree("visible"));
    const passwordInput = screen.getByLabelText("Новый пароль");
    await user.type(passwordInput, "private-password123");
    expect(passwordInput).toHaveValue("private-password123");

    rerender(tree("hidden"));
    rerender(tree("visible"));

    await vi.waitFor(() => expect(passwordInput).toHaveValue(""));
  });

  it("replaces an invalid reset link without showing a generic error toast", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(resetPasswordUrl, () =>
        HttpResponse.json(
          {
            statusCode: 400,
            errorCode: "invalid_reset_token",
            message: "Internal reset token details",
          },
          { status: 400 },
        ),
      ),
    );
    renderForm("expired-token");

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    await vi.waitFor(() =>
      expect(routerReplace).toHaveBeenCalledWith("/reset-password"),
    );
    expect(toastError).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("shows a specific message when the server rate limit is reached", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(resetPasswordUrl, () =>
        HttpResponse.json(
          {
            statusCode: 429,
            errorCode: "rate_limited",
            message: "Internal rate limit details",
          },
          { status: 429 },
        ),
      ),
    );
    renderForm();

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(rateLimitedErrorMessage, {
        duration: 5000,
        closeButton: true,
      }),
    );
    expect(routerReplace).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalledWith(
      "Не удалось изменить пароль. Попробуйте ещё раз",
      { duration: 5000, closeButton: true },
    );
  });

  it("shows server password validation errors next to the field", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(resetPasswordUrl, () =>
        HttpResponse.json(
          {
            statusCode: 400,
            errorCode: "validation_failed",
            message: "Internal password validation details",
            errors: [{ path: "password", code: "too_small", minimum: 8 }],
          },
          { status: 400 },
        ),
      ),
    );
    renderForm();

    const passwordInput = screen.getByLabelText("Новый пароль");
    await user.type(passwordInput, "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(
      await screen.findByText("Пароль: минимум 8 симв."),
    ).toBeInTheDocument();
    expect(passwordInput).toHaveValue("newpassword1");
    expect(toastError).not.toHaveBeenCalled();
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it("uses a generic toast for forbidden origin and an unknown-result status for network failure", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(resetPasswordUrl, () =>
        HttpResponse.json(
          {
            statusCode: 403,
            errorCode: "origin_refused",
            message: "Trusted origin configuration details",
          },
          { status: 403 },
        ),
      ),
    );
    renderForm();

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Не удалось изменить пароль. Попробуйте ещё раз",
        { duration: 5000, closeButton: true },
      ),
    );
    expect(routerReplace).not.toHaveBeenCalled();

    server.use(http.post(resetPasswordUrl, () => HttpResponse.error()));
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Не удалось подтвердить результат смены пароля. Попробуйте войти с новым паролем.",
    );
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it.each([502, 504])(
    "rechecks the session and shows an unknown result after HTTP %s",
    async (status) => {
      const user = userEvent.setup();
      const sessionCheck = vi.fn();
      const sessionUser = {
        id: "user-1",
        email: "user@example.com",
        name: "User",
      };
      server.use(
        http.post(resetPasswordUrl, () =>
          HttpResponse.json(
            { statusCode: status, message: "Proxy failure" },
            { status },
          ),
        ),
      );
      const queryClient = new QueryClient({
        defaultOptions: { mutations: { retry: false } },
      });
      queryClient.setQueryData(sessionQueryKey, sessionUser);
      queryClient.setQueryData(["private-projects"], ["project-1"]);
      renderForm(
        "account-reset-token",
        queryClient,
        http.get(meUrl, () => {
          sessionCheck();
          return HttpResponse.json(
            { statusCode: 401, message: "Unauthorized" },
            { status: 401 },
          );
        }),
      );

      await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
      await user.click(
        screen.getByRole("button", { name: "Сохранить пароль" }),
      );

      expect(await screen.findByRole("status")).toHaveTextContent(
        "Не удалось подтвердить результат смены пароля. Попробуйте войти с новым паролем.",
      );
      await vi.waitFor(() => expect(sessionCheck).toHaveBeenCalledOnce());
      expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
      expect(queryClient.getQueryData(["private-projects"])).toBeUndefined();
      expect(toastError).not.toHaveBeenCalled();
      expect(routerReplace).not.toHaveBeenCalled();
    },
  );

  it("не показывает устаревший результат сброса при новом входе во время /me", async () => {
    const user = userEvent.setup();
    const sessionCheck = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const session = {
      id: "user-1",
      email: "user@example.com",
      name: "User",
    };

    server.use(
      http.post(
        resetPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );

    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });

    queryClient.setQueryData(sessionQueryKey, session);

    renderForm(
      "test-token",
      queryClient,
      http.get(meUrl, async () => {
        started.resolve();
        await sessionCheck.promise;
        return new HttpResponse(null, { status: 401 });
      }),
    );

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));
    await started.promise;

    try {
      await storeSessionUser(queryClient, session);
      queryClient.setQueryData(["private-projects"], ["new-session-project"]);
    } finally {
      sessionCheck.resolve();
    }

    expect(
      await screen.findByRole("button", { name: "Сохранить пароль" }),
    ).toBeEnabled();

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(session);
    expect(queryClient.getQueryData(["private-projects"])).toEqual([
      "new-session-project",
    ]);
    expect(routerReplace).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });
});
