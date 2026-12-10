import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { RegisterForm } from "./register-form";

// Вне App Router useSearchParams возвращает null.
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

const registerUrl = `${API_URL}/api/auth/register`;

// Форме нужен QueryClient: внутри работают хуки мутаций на TanStack Query.
function setup(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
}

const submit = () =>
  userEvent.click(screen.getByRole("button", { name: "Создать аккаунт" }));

describe("RegisterForm", () => {
  it("показывает ошибки пустой формы после отправки", async () => {
    const onAccepted = vi.fn();
    setup(<RegisterForm onAccepted={onAccepted} />);

    await submit();

    expect(await screen.findByText("Введите имя")).toBeInTheDocument();
    expect(screen.getByText("Введите email")).toBeInTheDocument();
    expect(screen.getByText("Введите пароль")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Повторите пароль"),
    ).toHaveAccessibleDescription("Повторите пароль");
    expect(screen.getByLabelText("Имя")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText("Повторите пароль")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("сообщает о несовпадении паролей", async () => {
    const user = userEvent.setup();
    const onAccepted = vi.fn();
    setup(<RegisterForm onAccepted={onAccepted} />);

    await user.type(screen.getByLabelText("Пароль"), "password1");
    await user.type(screen.getByLabelText("Повторите пароль"), "password2");
    await submit();

    expect(await screen.findByText("Пароли не совпадают")).toBeInTheDocument();
  });

  it("после успешной регистрации зовёт onAccepted с email и паролем", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(registerUrl, () =>
        HttpResponse.json({ email: "new@company.ru" }, { status: 202 }),
      ),
    );
    const onAccepted = vi.fn();
    setup(<RegisterForm onAccepted={onAccepted} />);

    await user.type(screen.getByLabelText("Имя"), "Иван");
    await user.type(screen.getByLabelText("Рабочая почта"), "new@company.ru");
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.type(screen.getByLabelText("Повторите пароль"), "password123");
    await user.click(screen.getByRole("button", { name: "Создать аккаунт" }));

    await waitFor(() => {
      expect(onAccepted).toHaveBeenCalledWith("new@company.ru", "password123");
    });
  });
});
