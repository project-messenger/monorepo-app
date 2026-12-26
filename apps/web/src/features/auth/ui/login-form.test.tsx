import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Activity, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { LoginForm } from "./login-form";

// Имитируем pathname App Router: тест «ходит» на главную и обратно,
// меняя поле объекта, чтобы useLogin сбросил ошибку сервера при смене pathname.
const navigation = vi.hoisted(() => ({ pathname: "/login" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

const loginUrl = `${API_URL}/api/auth/login`;

// Фикстура соответствует типу User (@/shared/api): id — uuid, email, name.
const loggedInUser = {
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: "you@company.ru",
  name: "Иван",
};

// Форме нужен QueryClient: внутри работают хуки мутаций на TanStack Query.
function setup(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
    ),
  };
}

describe("LoginForm", () => {
  it("метка поля email такая же, как в регистрации", () => {
    const onAuthenticated = vi.fn();
    const onEmailNotVerified = vi.fn();
    setup(
      <LoginForm
        onAuthenticated={onAuthenticated}
        onEmailNotVerified={onEmailNotVerified}
      />,
    );

    expect(
      screen.getByRole("textbox", { name: "Рабочая почта" }),
    ).toHaveAttribute("type", "email");
  });

  it("ссылка восстановления ведёт на экран запроса письма", () => {
    setup(<LoginForm onAuthenticated={vi.fn()} onEmailNotVerified={vi.fn()} />);

    expect(
      screen.getByRole("link", {
        name: /Отправить ссылку для сброса пароля/,
      }),
    ).toHaveAttribute("href", "/forgot-password");
  });

  it("при успешном входе зовёт onAuthenticated с пользователем", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(loginUrl, () =>
        HttpResponse.json(loggedInUser, { status: 200 }),
      ),
    );
    const onAuthenticated = vi.fn();
    const onEmailNotVerified = vi.fn();
    setup(
      <LoginForm
        onAuthenticated={onAuthenticated}
        onEmailNotVerified={onEmailNotVerified}
      />,
    );

    await user.type(screen.getByLabelText("Рабочая почта"), loggedInUser.email);
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() => {
      expect(onAuthenticated).toHaveBeenCalledWith(loggedInUser);
    });
    expect(onEmailNotVerified).not.toHaveBeenCalled();
  });

  it("при 403 email_not_verified зовёт onEmailNotVerified, а не onAuthenticated", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(loginUrl, () =>
        HttpResponse.json(
          { statusCode: 403, errorCode: "email_not_verified", message: "x" },
          { status: 403 },
        ),
      ),
    );
    const onAuthenticated = vi.fn();
    const onEmailNotVerified = vi.fn();
    setup(
      <LoginForm
        onAuthenticated={onAuthenticated}
        onEmailNotVerified={onEmailNotVerified}
      />,
    );

    await user.type(screen.getByLabelText("Рабочая почта"), loggedInUser.email);
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() => {
      expect(onEmailNotVerified).toHaveBeenCalledWith(
        loggedInUser.email,
        "password123",
      );
    });
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("при 401 invalid_credentials показывает ошибку под кнопкой", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(loginUrl, () =>
        HttpResponse.json(
          {
            statusCode: 401,
            errorCode: "invalid_credentials",
            message: "english",
          },
          { status: 401 },
        ),
      ),
    );
    const onAuthenticated = vi.fn();
    const onEmailNotVerified = vi.fn();
    setup(
      <LoginForm
        onAuthenticated={onAuthenticated}
        onEmailNotVerified={onEmailNotVerified}
      />,
    );

    await user.type(screen.getByLabelText("Рабочая почта"), loggedInUser.email);
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Неверный email или пароль",
    );
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("сбрасывает ошибку сервера при возврате на страницу входа", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(loginUrl, () =>
        HttpResponse.json(
          {
            statusCode: 401,
            errorCode: "invalid_credentials",
            message: "english",
          },
          { status: 401 },
        ),
      ),
    );
    const onAuthenticated = vi.fn();
    const onEmailNotVerified = vi.fn();
    const { queryClient, rerender } = setup(
      <LoginForm
        onAuthenticated={onAuthenticated}
        onEmailNotVerified={onEmailNotVerified}
      />,
    );

    await user.type(screen.getByLabelText("Рабочая почта"), loggedInUser.email);
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Неверный email или пароль",
    );

    navigation.pathname = "/";
    rerender(
      <QueryClientProvider client={queryClient}>
        <LoginForm
          onAuthenticated={onAuthenticated}
          onEmailNotVerified={onEmailNotVerified}
        />
      </QueryClientProvider>,
    );

    navigation.pathname = "/login";
    rerender(
      <QueryClientProvider client={queryClient}>
        <LoginForm
          onAuthenticated={onAuthenticated}
          onEmailNotVerified={onEmailNotVerified}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("сбрасывает ошибку сервера после скрытия и повторного показа страницы Activity", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(loginUrl, () =>
        HttpResponse.json(
          {
            statusCode: 401,
            errorCode: "invalid_credentials",
            message: "english",
          },
          { status: 401 },
        ),
      ),
    );
    const onAuthenticated = vi.fn();
    const onEmailNotVerified = vi.fn();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const tree = (mode: "visible" | "hidden") => (
      <QueryClientProvider client={queryClient}>
        <Activity mode={mode}>
          <LoginForm
            onAuthenticated={onAuthenticated}
            onEmailNotVerified={onEmailNotVerified}
          />
        </Activity>
      </QueryClientProvider>
    );

    const { rerender } = render(tree("visible"));

    await user.type(screen.getByLabelText("Рабочая почта"), loggedInUser.email);
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Неверный email или пароль",
    );

    rerender(tree("hidden"));
    rerender(tree("visible"));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("блокирует кнопку входа, пока идёт запрос", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(loginUrl, async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return HttpResponse.json(loggedInUser, { status: 200 });
      }),
    );
    const onAuthenticated = vi.fn();
    const onEmailNotVerified = vi.fn();
    setup(
      <LoginForm
        onAuthenticated={onAuthenticated}
        onEmailNotVerified={onEmailNotVerified}
      />,
    );

    await user.type(screen.getByLabelText("Рабочая почта"), loggedInUser.email);
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Войти" })).toBeDisabled();
    });
    await waitFor(() => {
      expect(onAuthenticated).toHaveBeenCalledWith(loggedInUser);
    });
  });
});
