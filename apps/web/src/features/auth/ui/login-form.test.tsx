import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { LoginForm } from "./login-form";

vi.mock("next/navigation", () => ({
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

  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
}

describe("LoginForm", () => {
  it("labels the email field consistently with registration", () => {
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
});
