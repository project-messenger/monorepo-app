import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { API_URL } from "@/shared/config";
import { server } from "@/shared/api/mocks/node";

import { EmailVerification } from "./email-verification";

const verifyEmailUrl = `${API_URL}/api/auth/verify-email`;
const user = {
  id: "7f1c3a52-9a0e-4b3a-8f53-2a5f2b6f1e10",
  email: "anna@orbital.team",
  name: "Анна Смирнова",
};

function renderEmailVerification(onVerified = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });

  return {
    onVerified,
    ...render(
      <QueryClientProvider client={queryClient}>
        <EmailVerification
          email={user.email}
          password="example-password"
          onBack={vi.fn()}
          onVerified={onVerified}
        />
      </QueryClientProvider>,
    ),
  };
}

describe("EmailVerification", () => {
  it("does not submit a pasted code with more than six digits", async () => {
    const userEventInstance = userEvent.setup();
    const onVerified = vi.fn();
    let requestCount = 0;
    server.use(
      http.post(verifyEmailUrl, () => {
        requestCount += 1;
        return HttpResponse.json(user);
      }),
    );

    renderEmailVerification(onVerified);

    const codeInput = screen.getByRole("textbox", { name: "Код из письма" });
    const submitButton = screen.getByRole("button", {
      name: "Подтвердить почту",
    });

    await userEventInstance.click(codeInput);
    await userEventInstance.paste("1234567");

    expect(
      await screen.findByText("Код должен содержать ровно 6 цифр."),
    ).toBeInTheDocument();
    expect(codeInput).toHaveValue("");
    expect(submitButton).toBeDisabled();
    expect(requestCount).toBe(0);
    expect(onVerified).not.toHaveBeenCalled();
  });

  it("waits for the button click after a six-digit code is entered", async () => {
    const userEventInstance = userEvent.setup();
    const onVerified = vi.fn();
    let requestCount = 0;
    server.use(
      http.post(verifyEmailUrl, () => {
        requestCount += 1;
        return HttpResponse.json(user);
      }),
    );

    renderEmailVerification(onVerified);

    const codeInput = screen.getByRole("textbox", { name: "Код из письма" });
    const submitButton = screen.getByRole("button", {
      name: "Подтвердить почту",
    });

    await userEventInstance.click(codeInput);
    await userEventInstance.paste("001234");

    expect(codeInput).toHaveValue("001234");
    expect(submitButton).toBeEnabled();
    expect(requestCount).toBe(0);
    expect(onVerified).not.toHaveBeenCalled();

    await userEventInstance.click(submitButton);

    await waitFor(() => expect(onVerified).toHaveBeenCalledWith(user));
    expect(requestCount).toBe(1);
  });
});
