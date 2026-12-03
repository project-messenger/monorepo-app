import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AuthForm } from "./auth-form";

describe("AuthForm", () => {
  it("передаёт корректные данные регистрации в onSubmit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<AuthForm mode="register" onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Имя"), "Иван");
    await user.type(screen.getByLabelText("Рабочая почта"), "you@company.ru");
    await user.type(screen.getByLabelText("Пароль"), "password1");
    await user.type(screen.getByLabelText("Повторите пароль"), "password1");
    await user.click(screen.getByRole("checkbox"));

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
    expect(screen.getByRole("checkbox")).toHaveAccessibleDescription(
      "Нужно принять условия",
    );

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
      screen.getByRole("checkbox", {
        name: "Принимаю условия использования и политику конфиденциальности",
      }),
    ).toBeInTheDocument();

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
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", {
        name: "Запомнить меня",
      }),
    ).not.toBeInTheDocument();

    expect(screen.queryByLabelText("Имя")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Повторите пароль")).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "Принимаю условия использования и политику конфиденциальности",
      ),
    ).not.toBeInTheDocument();
  });
});
