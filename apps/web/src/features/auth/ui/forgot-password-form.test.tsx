import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { ForgotPasswordForm } from "./forgot-password-form";

describe("ForgotPasswordForm", () => {
  it("shows inline validation for empty and malformed email", async () => {
    const user = userEvent.setup();
    render(<ForgotPasswordForm />);

    expect(
      screen.getByRole("link", { name: "Вернуться ко входу" }),
    ).toHaveAttribute("href", "/login");

    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));
    expect(await screen.findByText("Введите email")).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Email" }), "bad");
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));
    expect(await screen.findByText("Некорректный email")).toBeInTheDocument();
  });

  it("keeps email after submission and re-enables the same button after cooldown", async () => {
    const user = userEvent.setup();
    render(<ForgotPasswordForm resendDelaySeconds={1} />);

    const emailInput = screen.getByRole("textbox", { name: "Email" });
    await user.type(emailInput, "you@company.ru");
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));

    expect(emailInput).toHaveValue("you@company.ru");
    expect(
      screen.getByText(
        "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Отправить ещё раз через 00:01"),
    ).toBeInTheDocument();

    const resendButton = await screen.findByRole("button", {
      name: "Отправить ссылку",
    });
    await user.click(resendButton);
    expect(
      screen.getByText("Отправить ещё раз через 00:01"),
    ).toBeInTheDocument();
  });

  it("starts the default 60-second countdown and resets it when the email changes", async () => {
    const user = userEvent.setup();
    render(<ForgotPasswordForm />);

    const emailInput = screen.getByRole("textbox", { name: "Email" });
    await user.type(emailInput, "you@company.ru");
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));
    expect(
      screen.getByText("Отправить ещё раз через 01:00"),
    ).toBeInTheDocument();

    await user.clear(emailInput);
    await user.type(emailInput, "other@company.ru");

    expect(
      screen.queryByText(
        "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля.",
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Отправить ссылку" }),
    ).toBeInTheDocument();
  });
});
