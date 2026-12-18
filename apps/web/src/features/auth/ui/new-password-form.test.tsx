import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { NewPasswordForm } from "./new-password-form";

describe("NewPasswordForm", () => {
  it("shows a required-field error", async () => {
    const user = userEvent.setup();
    render(<NewPasswordForm />);

    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByText("Введите пароль")).toBeInTheDocument();
    expect(screen.getByLabelText("Новый пароль")).toHaveAccessibleDescription(
      "Введите пароль",
    );
  });

  it("applies the registration minimum length to a new password", async () => {
    const user = userEvent.setup();
    render(<NewPasswordForm />);

    await user.type(screen.getByLabelText("Новый пароль"), "short");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(
      await screen.findByText("Пароль: минимум 8 симв."),
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Новый пароль"));
    await user.type(screen.getByLabelText("Новый пароль"), "password1");
    expect(
      screen.queryByText("Пароль: минимум 8 симв."),
    ).not.toBeInTheDocument();
  });
});
