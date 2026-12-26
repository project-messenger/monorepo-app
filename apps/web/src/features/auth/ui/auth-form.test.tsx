import { Activity, StrictMode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AuthForm } from "./auth-form";

// Имитируем pathname App Router: тесты «ходят» на главную и обратно,
// меняя поле объекта, чтобы useAuthForm сбросил состояние валидации.
const navigation = vi.hoisted(() => ({ pathname: "/login" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
}));

describe("AuthForm", () => {
  it("передаёт корректные данные регистрации в onSubmit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<AuthForm mode="register" onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Имя"), "Иван");
    await user.type(screen.getByLabelText("Рабочая почта"), "you@company.ru");
    await user.type(screen.getByLabelText("Пароль"), "password1");
    await user.type(screen.getByLabelText("Повторите пароль"), "password1");

    await user.click(screen.getByRole("button", { name: "Создать аккаунт" }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit).toHaveBeenCalledWith({
        name: "Иван",
        email: "you@company.ru",
        password: "password1",
      });
    });
  });

  it("передаёт корректные данные входа в onSubmit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<AuthForm mode="login" onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Рабочая почта"), "you@company.ru");
    await user.type(screen.getByLabelText("Пароль"), "password1");

    await user.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit).toHaveBeenCalledWith({
        email: "you@company.ru",
        password: "password1",
      });
    });
  });

  it("не вызывает onSubmit при невалидных данных регистрации", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<AuthForm mode="register" onSubmit={onSubmit} />);

    await user.click(screen.getByRole("button", { name: "Создать аккаунт" }));

    expect(await screen.findByText("Введите имя")).toBeInTheDocument();

    expect(screen.getByLabelText("Имя")).toHaveAccessibleDescription(
      "Введите имя",
    );
    expect(screen.getByLabelText("Рабочая почта")).toHaveAccessibleDescription(
      "Введите email",
    );
    expect(screen.getByLabelText("Пароль")).toHaveAccessibleDescription(
      "Введите пароль",
    );
    expect(
      screen.getByLabelText("Повторите пароль"),
    ).toHaveAccessibleDescription("Повторите пароль");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("не вызывает onSubmit при невалидных данных входа", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<AuthForm mode="login" onSubmit={onSubmit} />);

    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByText("Введите email")).toBeInTheDocument();
    expect(screen.getByText("Введите пароль")).toBeInTheDocument();

    expect(screen.getByLabelText("Рабочая почта")).toHaveAccessibleDescription(
      "Введите email",
    );
    expect(screen.getByLabelText("Пароль")).toHaveAccessibleDescription(
      "Введите пароль",
    );

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("отображает поля и элементы управления регистрации", () => {
    render(<AuthForm mode="register" onSubmit={vi.fn()} />);

    expect(screen.getByLabelText("Имя")).toBeInTheDocument();
    expect(screen.getByLabelText("Рабочая почта")).toBeInTheDocument();
    expect(screen.getByLabelText("Пароль")).toBeInTheDocument();
    expect(screen.getByLabelText("Повторите пароль")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Продолжая, вы принимаете условия использования и политику конфиденциальности.",
      ),
    ).toBeInTheDocument();

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByText("Запомнить меня")).not.toBeInTheDocument();
    expect(screen.queryByText("Забыли пароль?")).not.toBeInTheDocument();
  });

  it("отображает поля и элементы управления входа", () => {
    render(<AuthForm mode="login" onSubmit={vi.fn()} />);

    expect(screen.getByLabelText("Рабочая почта")).toBeInTheDocument();
    expect(screen.getByLabelText("Пароль")).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Забыли пароль?",
      }),
    ).toHaveAttribute("href", "/forgot-password");
    expect(
      screen.queryByRole("checkbox", {
        name: "Запомнить меня",
      }),
    ).not.toBeInTheDocument();

    expect(screen.queryByLabelText("Имя")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Повторите пароль")).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "Продолжая, вы принимаете условия использования и политику конфиденциальности.",
      ),
    ).not.toBeInTheDocument();
  });

  it("сбрасывает ошибки валидации и введённые значения при возврате на страницу входа", async () => {
    const user = userEvent.setup();

    const { rerender } = render(<AuthForm mode="login" onSubmit={vi.fn()} />);

    await user.type(screen.getByLabelText("Рабочая почта"), "you@company.ru");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByText("Введите пароль")).toBeInTheDocument();

    navigation.pathname = "/";
    rerender(<AuthForm mode="login" onSubmit={vi.fn()} />);

    navigation.pathname = "/login";
    rerender(<AuthForm mode="login" onSubmit={vi.fn()} />);

    await waitFor(() => {
      expect(screen.queryByText("Введите пароль")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Пароль")).not.toHaveAccessibleDescription(
        "Введите пароль",
      );
      expect(screen.getByLabelText("Рабочая почта")).toHaveValue("");
    });
  });

  it("сохранённые defaults из initialValues не воскрешаются после ухода и возврата", async () => {
    const initialValues = {
      email: "saved@company.ru",
      password: "saved-password",
    };

    const { rerender } = render(
      <AuthForm
        mode="login"
        onSubmit={vi.fn()}
        initialValues={initialValues}
      />,
    );

    expect(screen.getByLabelText("Рабочая почта")).toHaveValue(
      initialValues.email,
    );
    expect(screen.getByLabelText("Пароль")).toHaveValue(initialValues.password);

    navigation.pathname = "/register";
    rerender(
      <AuthForm
        mode="login"
        onSubmit={vi.fn()}
        initialValues={initialValues}
      />,
    );

    navigation.pathname = "/login";
    rerender(
      <AuthForm
        mode="login"
        onSubmit={vi.fn()}
        initialValues={initialValues}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Рабочая почта")).toHaveValue("");
      expect(screen.getByLabelText("Пароль")).toHaveValue("");
    });
  });

  it("после скрытия страницы Activity и повторного показа форма пуста", async () => {
    const user = userEvent.setup();

    const tree = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <AuthForm mode="login" onSubmit={vi.fn()} />
      </Activity>
    );

    const { rerender } = render(tree("visible"));

    await user.type(screen.getByLabelText("Рабочая почта"), "you@company.ru");
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(await screen.findByText("Введите пароль")).toBeInTheDocument();

    rerender(tree("hidden"));
    rerender(tree("visible"));

    await waitFor(() => {
      expect(screen.getByLabelText("Рабочая почта")).toHaveValue("");
      expect(screen.getByLabelText("Пароль")).toHaveValue("");
      expect(screen.queryByText("Введите пароль")).not.toBeInTheDocument();
    });
  });

  it("двойной вызов эффектов в StrictMode не стирает сохранённые initialValues", async () => {
    const initialValues = {
      email: "saved@company.ru",
      password: "saved-password",
    };

    render(
      <StrictMode>
        <AuthForm
          mode="login"
          onSubmit={vi.fn()}
          initialValues={initialValues}
        />
      </StrictMode>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Рабочая почта")).toHaveValue(
        initialValues.email,
      );
      expect(screen.getByLabelText("Пароль")).toHaveValue(
        initialValues.password,
      );
    });
  });
});
