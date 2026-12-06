import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { RegisterForm } from "./register-form";

// Вне App Router useSearchParams возвращает null.
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

const submit = () =>
  userEvent.click(screen.getByRole("button", { name: "Создать аккаунт" }));

describe("RegisterForm", () => {
  it("показывает ошибки пустой формы после отправки", async () => {
    render(<RegisterForm />);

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
    render(<RegisterForm />);

    await user.type(screen.getByLabelText("Пароль"), "password1");
    await user.type(screen.getByLabelText("Повторите пароль"), "password2");
    await submit();

    expect(await screen.findByText("Пароли не совпадают")).toBeInTheDocument();
  });
});
