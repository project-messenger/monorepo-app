import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getInvitationsControllerPreviewQueryKey,
  sessionQueryKey,
} from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

import { InviteScreen } from "./invite-screen";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  // Форма входа читает pathname и search-параметры (useAuthForm, useLogin,
  // OAuthButtons).
  usePathname: () => "/invite/invite-token",
  useSearchParams: () => new URLSearchParams(),
}));

const TOKEN = "invite-token";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const PREVIEW = {
  email: "new@example.com",
  role: "member",
  workspaceName: "Команда",
  workspaceId: WORKSPACE_ID,
  hasAccount: false,
};
const USER = {
  id: "22222222-2222-4222-8222-222222222222",
  email: "new@example.com",
  name: "Новый",
};
const EXISTING_USER = {
  id: "33333333-3333-4333-8333-333333333333",
  email: "existing@example.com",
  name: "Существующий",
};
const OTHER_USER = {
  id: "44444444-4444-4444-8444-444444444444",
  email: "other@example.com",
  name: "Другой",
};
const EXISTING_PREVIEW = {
  ...PREVIEW,
  email: "existing@example.com",
  hasAccount: true,
};
const ACCEPTED_WORKSPACE_ID = "55555555-5555-5555-8555-555555555555";
const ACCEPTED_WORKSPACE = {
  id: ACCEPTED_WORKSPACE_ID,
  name: "Команда",
  role: "member",
};
// Текст неопределённого 5xx регистрации из use-invite-page (REGISTER_ERROR_UNCERTAIN).
const REGISTER_ERROR_UNCERTAIN =
  "Не удалось завершить регистрацию: возможно, аккаунт уже создан. Войдите под этим email или попробуйте зарегистрироваться ещё раз.";

const previewUrl = `${API_URL}/api/invitations/by-token/${TOKEN}`;
const registerUrl = `${previewUrl}/register`;
const acceptUrl = `${previewUrl}/accept`;
const loginUrl = `${API_URL}/api/auth/login`;
const logoutUrl = `${API_URL}/api/auth/logout`;
const workspacesUrl = `${API_URL}/api/workspaces`;

function renderScreen() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <InviteScreen token={TOKEN} />
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  replace.mockReset();
  // Анонимный пользователь: useSession переводит 401 в data: null.
  server.use(
    http.get(`${API_URL}/api/auth/me`, () =>
      HttpResponse.json(
        { statusCode: 401, message: "Unauthorized" },
        { status: 401 },
      ),
    ),
  );
});

describe("InviteScreen", () => {
  it("показывает загрузку, пока идёт preview", () => {
    server.use(
      http.get(previewUrl, async () => {
        await delay(10_000);
        return HttpResponse.json(PREVIEW);
      }),
    );

    renderScreen();

    expect(
      screen.getByRole("status", { name: "Загрузка приглашения" }),
    ).toBeVisible();
  });

  it("404 preview показывает «Ссылка недействительна»", async () => {
    server.use(
      http.get(previewUrl, () =>
        HttpResponse.json(
          { statusCode: 404, message: "Invitation not found" },
          { status: 404 },
        ),
      ),
    );

    renderScreen();

    expect(
      await screen.findByText("Ссылка недействительна"),
    ).toBeInTheDocument();
  });

  it("регистрация сохраняет public preview без повторного 404 и переходит в пространство", async () => {
    let previewRequests = 0;
    let registered = false;
    server.use(
      http.get(previewUrl, () => {
        previewRequests += 1;
        // После регистрации токен уже недействителен: повторный preview дал бы
        // 404 и на мгновение показал бы «Ссылка недействительна».
        if (registered) {
          return HttpResponse.json(
            { statusCode: 404, message: "Invitation not found" },
            { status: 404 },
          );
        }
        return HttpResponse.json(PREVIEW);
      }),
      http.post(registerUrl, () => {
        registered = true;
        return HttpResponse.json(USER, { status: 201 });
      }),
    );

    const queryClient = renderScreen();
    queryClient.setQueryData(["direct-messages"], [{ id: "dm-1" }]);

    await userEvent.type(
      await screen.findByLabelText("Имя"),
      "Новый Пользователь",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.type(
      screen.getByLabelText("Подтверждение пароля"),
      "secret-pass-1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    );

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers(WORKSPACE_ID),
      ),
    );
    expect(queryClient.getQueryData(["direct-messages"])).toBeUndefined();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(USER);
    expect(previewRequests).toBe(1);
    expect(
      queryClient.getQueryData(getInvitationsControllerPreviewQueryKey(TOKEN)),
    ).toEqual(PREVIEW);
    expect(
      screen.queryByText("Ссылка недействительна"),
    ).not.toBeInTheDocument();

    // Даже после последующих эффектов сессии public query не удаляется и не
    // запускает повторный запрос за уже использованным приглашением.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(previewRequests).toBe(1);
    expect(
      screen.queryByText("Ссылка недействительна"),
    ).not.toBeInTheDocument();
  });

  it("409 email_taken показывает подсказку войти", async () => {
    server.use(
      http.get(previewUrl, () => HttpResponse.json(PREVIEW)),
      http.post(registerUrl, () =>
        HttpResponse.json(
          { errorCode: "email_taken", message: "Email already taken" },
          { status: 409 },
        ),
      ),
    );

    renderScreen();

    await userEvent.type(
      await screen.findByLabelText("Имя"),
      "Новый Пользователь",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.type(
      screen.getByLabelText("Подтверждение пароля"),
      "secret-pass-1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Аккаунт с таким email уже существует, войдите",
    );

    // Подсказка форсит форму входа с приглашённым email.
    expect(await screen.findByLabelText("Рабочая почта")).toHaveValue(
      PREVIEW.email,
    );
    expect(
      screen.queryByRole("button", { name: "Создать аккаунт и войти" }),
    ).not.toBeInTheDocument();
  });

  it("429 rate_limited при регистрации показывает сообщение о лимите", async () => {
    server.use(
      http.get(previewUrl, () => HttpResponse.json(PREVIEW)),
      http.post(registerUrl, () =>
        HttpResponse.json(
          {
            statusCode: 429,
            errorCode: "rate_limited",
            message: "Too many requests. Please wait before trying again.",
          },
          { status: 429 },
        ),
      ),
    );

    renderScreen();

    await userEvent.type(
      await screen.findByLabelText("Имя"),
      "Новый Пользователь",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.type(
      screen.getByLabelText("Подтверждение пароля"),
      "secret-pass-1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Слишком много попыток, попробуйте позже",
    );
    expect(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    ).toBeVisible();
    expect(replace).not.toHaveBeenCalled();
  });

  it("5xx при регистрации: показывает восстановление, вход ведёт в пространство", async () => {
    server.use(
      http.get(previewUrl, () => HttpResponse.json(PREVIEW)),
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
      http.post(loginUrl, () => HttpResponse.json(USER)),
      // Членство есть — редирект в пространство идёт напрямую.
      http.get(workspacesUrl, () =>
        HttpResponse.json([
          { id: WORKSPACE_ID, name: "Команда", role: "member" },
        ]),
      ),
    );

    renderScreen();

    await userEvent.type(
      await screen.findByLabelText("Имя"),
      "Новый Пользователь",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.type(
      screen.getByLabelText("Подтверждение пароля"),
      "secret-pass-1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    );

    // 5xx: результат не определён — форма входа с подсказкой и повторной регистрацией.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      REGISTER_ERROR_UNCERTAIN,
    );
    expect(await screen.findByLabelText("Рабочая почта")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers(WORKSPACE_ID),
      ),
    );
  });

  it.each([false, true])(
    "после 5xx вход под другим аккаунтом показывает несовпадение (preview 404: %s), а не пространство",
    async (previewGone) => {
      // Флаг включает 404 для preview — экран несовпадения не должен зависеть от него.
      let invitationGone = false;
      server.use(
        http.get(previewUrl, () =>
          invitationGone
            ? HttpResponse.json(
                { statusCode: 404, message: "Invitation not found" },
                { status: 404 },
              )
            : HttpResponse.json(PREVIEW),
        ),
        http.post(registerUrl, () =>
          HttpResponse.json(
            { statusCode: 500, message: "Internal server error" },
            { status: 500 },
          ),
        ),
        http.post(loginUrl, () => HttpResponse.json(OTHER_USER)),
      );

      renderScreen();

      await userEvent.type(
        await screen.findByLabelText("Имя"),
        "Новый Пользователь",
      );
      await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
      await userEvent.type(
        screen.getByLabelText("Подтверждение пароля"),
        "secret-pass-1",
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Создать аккаунт и войти" }),
      );

      expect(await screen.findByRole("alert")).toHaveTextContent(
        REGISTER_ERROR_UNCERTAIN,
      );
      if (previewGone) invitationGone = true;
      const emailInput = await screen.findByLabelText("Рабочая почта");
      await userEvent.clear(emailInput);
      await userEvent.type(emailInput, OTHER_USER.email);
      await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
      await userEvent.click(screen.getByRole("button", { name: "Войти" }));

      expect(await screen.findByText("Неверный аккаунт")).toBeInTheDocument();
      expect(
        screen.getByText(
          "Приглашение оформлено на new@example.com, а вы вошли как other@example.com.",
        ),
      ).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalledWith(
        ROUTES.workspaceMembers(WORKSPACE_ID),
      );
    },
  );

  it("после 5xx вход тем же email без членства показывает принятие приглашения", async () => {
    server.use(
      http.get(previewUrl, () => HttpResponse.json(PREVIEW)),
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
      http.post(loginUrl, () => HttpResponse.json(USER)),
      http.get(workspacesUrl, () => HttpResponse.json([])),
      http.post(acceptUrl, () =>
        HttpResponse.json(ACCEPTED_WORKSPACE, { status: 201 }),
      ),
    );

    renderScreen();

    await userEvent.type(
      await screen.findByLabelText("Имя"),
      "Новый Пользователь",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.type(
      screen.getByLabelText("Подтверждение пароля"),
      "secret-pass-1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      REGISTER_ERROR_UNCERTAIN,
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));

    // Членства нет: recovery сброшен, остаётся принятие приглашения.
    expect(
      await screen.findByRole("button", { name: "Принять приглашение" }),
    ).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalledWith(
      ROUTES.workspaceMembers(WORKSPACE_ID),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Принять приглашение" }),
    );

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers(ACCEPTED_WORKSPACE_ID),
      ),
    );
  });

  it("после 5xx при регистрации остаётся форма входа, даже если приглашение стало недействительным", async () => {
    // Флаг включает 404 для preview после неопределённой регистрации.
    let invitationGone = false;
    server.use(
      http.get(previewUrl, () =>
        invitationGone
          ? HttpResponse.json(
              { statusCode: 404, message: "Invitation not found" },
              { status: 404 },
            )
          : HttpResponse.json(PREVIEW),
      ),
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );

    const queryClient = renderScreen();

    await userEvent.type(
      await screen.findByLabelText("Имя"),
      "Новый Пользователь",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.type(
      screen.getByLabelText("Подтверждение пароля"),
      "secret-pass-1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    );

    // Восстановление уже показано; теперь приглашение исчезает из preview.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      REGISTER_ERROR_UNCERTAIN,
    );
    invitationGone = true;
    await act(() =>
      queryClient.invalidateQueries({
        queryKey: getInvitationsControllerPreviewQueryKey(TOKEN),
      }),
    );

    // Ветка восстановления проверяется раньше invalid-link: остаёмся на входе.
    expect(
      screen.getByRole("heading", {
        name: "Войдите, чтобы принять приглашение",
      }),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      REGISTER_ERROR_UNCERTAIN,
    );
    expect(
      screen.getByRole("button", { name: "Повторить регистрацию" }),
    ).toBeVisible();
    // Нейтральный текст: после 5xx аккаунт мог и не создаться,
    // утверждать «аккаунт уже есть» нельзя.
    expect(
      screen.getByText(
        "Войдите под new@example.com или повторите регистрацию — мы не смогли подтвердить, создан ли аккаунт.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/У вас уже есть аккаунт/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Ссылка недействительна"),
    ).not.toBeInTheDocument();
  });

  it("ошибка проверки членства сохраняет восстановление и позволяет повторить проверку", async () => {
    let invitationGone = false;
    let membershipAvailable = false;
    let workspacesRequests = 0;
    server.use(
      http.get(previewUrl, () =>
        invitationGone
          ? HttpResponse.json(
              { statusCode: 404, message: "Invitation not found" },
              { status: 404 },
            )
          : HttpResponse.json(PREVIEW),
      ),
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
      http.post(loginUrl, () => HttpResponse.json(USER)),
      http.get(workspacesUrl, () => {
        workspacesRequests += 1;
        if (!membershipAvailable) {
          return HttpResponse.json(
            { statusCode: 500, message: "Internal server error" },
            { status: 500 },
          );
        }
        return HttpResponse.json([
          { id: WORKSPACE_ID, name: "Команда", role: "member" },
        ]);
      }),
    );
    const queryClient = renderScreen();

    await userEvent.type(
      await screen.findByLabelText("Имя"),
      "Новый Пользователь",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.type(
      screen.getByLabelText("Подтверждение пароля"),
      "secret-pass-1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      REGISTER_ERROR_UNCERTAIN,
    );
    // Приглашение могло исчезнуть: recovery обязан пережить и ошибку проверки.
    invitationGone = true;
    await act(() =>
      queryClient.invalidateQueries({
        queryKey: getInvitationsControllerPreviewQueryKey(TOKEN),
      }),
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));

    expect(
      await screen.findByRole("heading", {
        name: "Не удалось проверить доступ",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Проверить ещё раз" }),
    ).toBeVisible();
    expect(
      screen.queryByText("Ссылка недействительна"),
    ).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    // Проверка членства запускается один раз, несмотря на эффект и вход.
    expect(workspacesRequests).toBe(1);

    membershipAvailable = true;
    await userEvent.click(
      screen.getByRole("button", { name: "Проверить ещё раз" }),
    );

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers(WORKSPACE_ID),
      ),
    );
    expect(workspacesRequests).toBeGreaterThanOrEqual(2);
  });

  it("после 5xx сессия из другой вкладки проходит проверку членства", async () => {
    let workspacesRequests = 0;
    server.use(
      http.get(previewUrl, () => HttpResponse.json(PREVIEW)),
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
      http.get(workspacesUrl, () => {
        workspacesRequests += 1;
        return HttpResponse.json([
          { id: WORKSPACE_ID, name: "Команда", role: "member" },
        ]);
      }),
    );
    const queryClient = renderScreen();

    await userEvent.type(
      await screen.findByLabelText("Имя"),
      "Новый Пользователь",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.type(
      screen.getByLabelText("Подтверждение пароля"),
      "secret-pass-1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      REGISTER_ERROR_UNCERTAIN,
    );

    await act(async () => {
      queryClient.setQueryData(sessionQueryKey, USER);
    });

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers(WORKSPACE_ID),
      ),
    );
    expect(workspacesRequests).toBe(1);
  });

  it("возвращает к форме регистрации по кнопке повторной регистрации", async () => {
    server.use(
      http.get(previewUrl, () => HttpResponse.json(PREVIEW)),
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );

    renderScreen();

    await userEvent.type(
      await screen.findByLabelText("Имя"),
      "Новый Пользователь",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.type(
      screen.getByLabelText("Подтверждение пароля"),
      "secret-pass-1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    );

    await userEvent.click(
      await screen.findByRole("button", { name: "Повторить регистрацию" }),
    );

    // Превью валидно: сброс восстановления возвращает форму регистрации.
    expect(
      screen.getByRole("heading", { name: "Регистрация по приглашению" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Имя")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Создать аккаунт и войти" }),
    ).toBeVisible();
  });

  it("есть аккаунт: логин с предзаполненным email ведёт к принятию", async () => {
    server.use(
      http.get(previewUrl, () => HttpResponse.json(EXISTING_PREVIEW)),
      http.post(loginUrl, () => HttpResponse.json(EXISTING_USER)),
      http.post(acceptUrl, () =>
        HttpResponse.json(ACCEPTED_WORKSPACE, { status: 201 }),
      ),
    );

    const queryClient = renderScreen();
    // Хук отменяет активные запросы и чистит не-session кэш перед записью пользователя.
    const cancelSpy = vi.spyOn(queryClient, "cancelQueries");
    queryClient.setQueryData(["direct-messages"], [{ id: "dm-1" }]);

    const emailInput = await screen.findByLabelText("Рабочая почта");
    expect(emailInput).toHaveValue("existing@example.com");
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() => expect(cancelSpy).toHaveBeenCalled());
    await waitFor(() =>
      expect(queryClient.getQueryData(sessionQueryKey)).toEqual(EXISTING_USER),
    );
    expect(queryClient.getQueryData(["direct-messages"])).toBeUndefined();

    await userEvent.click(
      await screen.findByRole("button", { name: "Принять приглашение" }),
    );

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers(ACCEPTED_WORKSPACE_ID),
      ),
    );
  });

  it("вошёл под приглашённым email: кнопка принятия сразу видна", async () => {
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(EXISTING_USER),
      ),
      http.get(previewUrl, () => HttpResponse.json(EXISTING_PREVIEW)),
      http.post(acceptUrl, () =>
        HttpResponse.json(ACCEPTED_WORKSPACE, { status: 201 }),
      ),
    );

    renderScreen();

    await userEvent.click(
      await screen.findByRole("button", { name: "Принять приглашение" }),
    );

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers(ACCEPTED_WORKSPACE_ID),
      ),
    );
  });

  it("вошёл под другим email: показать несовпадение без кнопки принятия", async () => {
    server.use(
      http.get(`${API_URL}/api/auth/me`, () => HttpResponse.json(OTHER_USER)),
      http.get(previewUrl, () => HttpResponse.json(EXISTING_PREVIEW)),
    );

    renderScreen();

    expect(await screen.findByText("Неверный аккаунт")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Приглашение оформлено на existing@example.com, а вы вошли как other@example.com.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Принять приглашение/ }),
    ).not.toBeInTheDocument();
  });

  it("вошёл под другим email: выход чистит сессию и возвращает на приглашение", async () => {
    server.use(
      http.get(`${API_URL}/api/auth/me`, () => HttpResponse.json(OTHER_USER)),
      http.get(previewUrl, () => HttpResponse.json(EXISTING_PREVIEW)),
      http.post(logoutUrl, () => new HttpResponse(null, { status: 204 })),
    );

    const queryClient = renderScreen();

    await userEvent.click(
      await screen.findByRole("button", { name: "Выйти из аккаунта" }),
    );

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(ROUTES.invite(TOKEN)),
    );
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
  });

  it("ошибка выхода: показывает alert и остаётся на экране", async () => {
    server.use(
      http.get(`${API_URL}/api/auth/me`, () => HttpResponse.json(OTHER_USER)),
      http.get(previewUrl, () => HttpResponse.json(EXISTING_PREVIEW)),
      http.post(logoutUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );

    renderScreen();

    await userEvent.click(
      await screen.findByRole("button", { name: "Выйти из аккаунта" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось выйти, попробуйте ещё раз",
    );
    // Ошибка выхода не чистит сессию и не редиректит: остаёмся на несовпадении.
    expect(replace).not.toHaveBeenCalled();
  });

  it("403 invitation_email_mismatch при принятии показывает ошибку", async () => {
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(EXISTING_USER),
      ),
      http.get(previewUrl, () => HttpResponse.json(EXISTING_PREVIEW)),
      http.post(acceptUrl, () =>
        HttpResponse.json(
          {
            errorCode: "invitation_email_mismatch",
            message: "Invitation email mismatch",
          },
          { status: 403 },
        ),
      ),
    );

    renderScreen();

    await userEvent.click(
      await screen.findByRole("button", { name: "Принять приглашение" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Приглашение оформлено на другой email. Войдите под аккаунтом, на который оформлено приглашение.",
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it("вошёл под приглашённым email, но ссылка устарела: 404 при принятии", async () => {
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(EXISTING_USER),
      ),
      http.get(previewUrl, () => HttpResponse.json(EXISTING_PREVIEW)),
      http.post(acceptUrl, () =>
        HttpResponse.json(
          { statusCode: 404, message: "Invitation not found" },
          { status: 404 },
        ),
      ),
    );

    renderScreen();

    await userEvent.click(
      await screen.findByRole("button", { name: "Принять приглашение" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ссылка устарела или уже использована. Попросите администратора пространства отправить приглашение заново.",
    );
    expect(replace).not.toHaveBeenCalled();
  });
});
