import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Activity, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { RegisterForm } from "./register-form";

// Имитируем pathname App Router: тест «ходит» на главную и обратно,
// меняя поле объекта, чтобы useRegister сбросил ошибку сервера при смене pathname.
const navigation = vi.hoisted(() => ({ pathname: "/register" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

const registerUrl = `${API_URL}/api/auth/register`;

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

  it("при 400 email_taken показывает ошибку поля email", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 400, errorCode: "email_taken", message: "english" },
          { status: 400 },
        ),
      ),
    );
    const onAccepted = vi.fn();
    setup(<RegisterForm onAccepted={onAccepted} />);

    await user.type(screen.getByLabelText("Имя"), "Иван");
    await user.type(screen.getByLabelText("Рабочая почта"), "new@company.ru");
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.type(screen.getByLabelText("Повторите пароль"), "password123");
    await user.click(screen.getByRole("button", { name: "Создать аккаунт" }));

    expect(await screen.findByText("Этот email уже занят")).toBeInTheDocument();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("при правке email серверная ошибка поля очищается", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 400, errorCode: "email_taken", message: "english" },
          { status: 400 },
        ),
      ),
    );
    const onAccepted = vi.fn();
    setup(<RegisterForm onAccepted={onAccepted} />);

    await user.type(screen.getByLabelText("Имя"), "Иван");
    await user.type(screen.getByLabelText("Рабочая почта"), "new@company.ru");
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.type(screen.getByLabelText("Повторите пароль"), "password123");
    await user.click(screen.getByRole("button", { name: "Создать аккаунт" }));

    expect(await screen.findByText("Этот email уже занят")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Рабочая почта"));
    await user.type(screen.getByLabelText("Рабочая почта"), "other@company.ru");

    await waitFor(() => {
      expect(screen.queryByText("Этот email уже занят")).toBeNull();
    });
  });

  it("сбрасывает серверную ошибку поля при возврате на страницу регистрации", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 400, errorCode: "email_taken", message: "english" },
          { status: 400 },
        ),
      ),
    );
    const onAccepted = vi.fn();
    const { queryClient, rerender } = setup(
      <RegisterForm onAccepted={onAccepted} />,
    );

    await user.type(screen.getByLabelText("Имя"), "Иван");
    await user.type(screen.getByLabelText("Рабочая почта"), "new@company.ru");
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.type(screen.getByLabelText("Повторите пароль"), "password123");
    await submit();

    expect(await screen.findByText("Этот email уже занят")).toBeInTheDocument();

    navigation.pathname = "/";
    rerender(
      <QueryClientProvider client={queryClient}>
        <RegisterForm onAccepted={onAccepted} />
      </QueryClientProvider>,
    );

    navigation.pathname = "/register";
    rerender(
      <QueryClientProvider client={queryClient}>
        <RegisterForm onAccepted={onAccepted} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.queryByText("Этот email уже занят")).toBeNull();
    });
  });

  it("сбрасывает серверную ошибку поля после скрытия и повторного показа страницы Activity", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(registerUrl, () =>
        HttpResponse.json(
          { statusCode: 400, errorCode: "email_taken", message: "english" },
          { status: 400 },
        ),
      ),
    );
    const onAccepted = vi.fn();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const tree = (mode: "visible" | "hidden") => (
      <QueryClientProvider client={queryClient}>
        <Activity mode={mode}>
          <RegisterForm onAccepted={onAccepted} />
        </Activity>
      </QueryClientProvider>
    );

    const { rerender } = render(tree("visible"));

    await user.type(screen.getByLabelText("Имя"), "Иван");
    await user.type(screen.getByLabelText("Рабочая почта"), "new@company.ru");
    await user.type(screen.getByLabelText("Пароль"), "password123");
    await user.type(screen.getByLabelText("Повторите пароль"), "password123");
    await submit();

    expect(await screen.findByText("Этот email уже занят")).toBeInTheDocument();

    rerender(tree("hidden"));
    rerender(tree("visible"));

    await waitFor(() => {
      expect(screen.queryByText("Этот email уже занят")).toBeNull();
    });
  });

  it("восстанавливает email из initialValues при возврате с подтверждения", () => {
    setup(
      <RegisterForm
        initialValues={{ email: "new@company.ru" }}
        onAccepted={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Рабочая почта")).toHaveValue(
      "new@company.ru",
    );
  });
});
