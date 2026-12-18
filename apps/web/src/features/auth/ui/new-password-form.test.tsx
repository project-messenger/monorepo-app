import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { NewPasswordForm } from "./new-password-form";

const resetPasswordUrl = `${API_URL}/api/auth/reset-password`;

function renderForm(token = "test-token") {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <NewPasswordForm token={token} />
    </QueryClientProvider>,
  );
}

describe("NewPasswordForm", () => {
  it("shows a required-field error", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    expect(await screen.findByText("Введите пароль")).toBeInTheDocument();
    expect(screen.getByLabelText("Новый пароль")).toHaveAccessibleDescription(
      "Введите пароль",
    );
  });

  it("applies the registration minimum length to a new password", async () => {
    const user = userEvent.setup();
    renderForm();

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

  it("submits the token from the URL together with the password", async () => {
    const user = userEvent.setup();
    const requestBody = vi.fn();
    server.use(
      http.post(resetPasswordUrl, async ({ request }) => {
        requestBody(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderForm("token-from-email-link");

    await user.type(screen.getByLabelText("Новый пароль"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Сохранить пароль" }));

    await vi.waitFor(() =>
      expect(requestBody).toHaveBeenCalledWith({
        token: "token-from-email-link",
        password: "newpassword1",
      }),
    );
  });
});
