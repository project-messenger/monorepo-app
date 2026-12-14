import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sessionQueryKey } from "@/shared/api";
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

const previewUrl = `${API_URL}/api/invitations/by-token/${TOKEN}`;
const registerUrl = `${previewUrl}/register`;
const acceptUrl = `${previewUrl}/accept`;
const loginUrl = `${API_URL}/api/auth/login`;
const logoutUrl = `${API_URL}/api/auth/logout`;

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

  it("регистрация без аккаунта: сабмит переходит в пространство приглашения", async () => {
    server.use(
      http.get(previewUrl, () => HttpResponse.json(PREVIEW)),
      http.post(registerUrl, () => HttpResponse.json(USER, { status: 201 })),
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

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers(WORKSPACE_ID),
      ),
    );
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

    // 5xx: аккаунт и членство уже созданы — форсим вход с подсказкой.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Аккаунт уже создан. Войдите под этим email — вы уже участник пространства.",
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

  it("есть аккаунт: логин с предзаполненным email ведёт к принятию", async () => {
    server.use(
      http.get(previewUrl, () => HttpResponse.json(EXISTING_PREVIEW)),
      http.post(loginUrl, () => HttpResponse.json(EXISTING_USER)),
      http.post(acceptUrl, () =>
        HttpResponse.json(ACCEPTED_WORKSPACE, { status: 201 }),
      ),
    );

    const queryClient = renderScreen();
    // Хук отменяет запущенный /api/auth/me перед записью пользователя в кэш.
    const cancelSpy = vi.spyOn(queryClient, "cancelQueries");

    const emailInput = await screen.findByLabelText("Рабочая почта");
    expect(emailInput).toHaveValue("existing@example.com");
    await userEvent.type(screen.getByLabelText("Пароль"), "secret-pass-1");
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() =>
      expect(cancelSpy).toHaveBeenCalledWith({ queryKey: sessionQueryKey }),
    );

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
