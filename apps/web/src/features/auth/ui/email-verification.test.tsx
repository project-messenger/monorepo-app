import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { API_URL } from "@/shared/config";
import { server } from "@/shared/api/mocks/node";

import { EmailVerification } from "./email-verification";

const { toastError, toastSuccess } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

const verifyEmailUrl = `${API_URL}/api/auth/verify-email`;
const user = {
  id: "7f1c3a52-9a0e-4b3a-8f53-2a5f2b6f1e10",
  email: "anna@orbital.team",
  name: "Анна Смирнова",
};

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

function renderEmailVerification(onVerified = vi.fn(), onBack = vi.fn()) {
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
          onBack={onBack}
          onVerified={onVerified}
        />
      </QueryClientProvider>,
    ),
  };
}

describe("EmailVerification", () => {
  it("shows invalid_code as a toast and clears the code", async () => {
    const userEventInstance = userEvent.setup();
    server.use(
      http.post(verifyEmailUrl, () =>
        HttpResponse.json(
          { errorCode: "invalid_code", message: "Invalid code" },
          { status: 400 },
        ),
      ),
    );

    renderEmailVerification();

    const codeInput = screen.getByRole("textbox", {
      name: "Шестизначный код",
    });
    await userEventInstance.click(codeInput);
    await userEventInstance.paste("001234");
    await userEventInstance.click(
      screen.getByRole("button", { name: "Подтвердить почту" }),
    );

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Неверный код. Проверьте его и попробуйте ещё раз.",
        { duration: 5000, closeButton: true },
      ),
    );
    expect(codeInput).toHaveValue("");
  });

  it("shows code_expired as a toast while resend is in cooldown", async () => {
    const userEventInstance = userEvent.setup();
    server.use(
      http.post(verifyEmailUrl, () =>
        HttpResponse.json(
          { errorCode: "code_expired", message: "Code expired" },
          { status: 400 },
        ),
      ),
    );

    renderEmailVerification();

    await userEventInstance.click(
      screen.getByRole("textbox", { name: "Шестизначный код" }),
    );
    await userEventInstance.paste("001234");
    await userEventInstance.click(
      screen.getByRole("button", { name: "Подтвердить почту" }),
    );

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Код больше не действует: истёк срок или закончились попытки. Запросите новый код.",
        { duration: 5000, closeButton: true },
      ),
    );
    expect(
      screen.getByRole("button", { name: /^Повторная отправка/ }),
    ).toBeDisabled();
  });

  it("shows backend errors in a toast and returns to the form for invalid credentials", async () => {
    const userEventInstance = userEvent.setup();
    const onBack = vi.fn();
    server.use(
      http.post(verifyEmailUrl, () =>
        HttpResponse.json(
          {
            statusCode: 401,
            errorCode: "invalid_credentials",
            message: "Invalid credentials",
          },
          { status: 401 },
        ),
      ),
    );

    renderEmailVerification(vi.fn(), onBack);

    await userEventInstance.click(
      screen.getByRole("textbox", { name: "Шестизначный код" }),
    );
    await userEventInstance.paste("001234");
    await userEventInstance.click(
      screen.getByRole("button", { name: "Подтвердить почту" }),
    );

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError).toHaveBeenCalledWith(
      "Пароль больше не подходит. Вернитесь к форме и попробуйте снова.",
      { duration: 5000, closeButton: true },
    );
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("returns to the form when the user chooses to change the email", async () => {
    const userEventInstance = userEvent.setup();
    const onBack = vi.fn();

    renderEmailVerification(vi.fn(), onBack);

    await userEventInstance.click(
      screen.getByRole("button", { name: "Изменить почту" }),
    );

    expect(onBack).toHaveBeenCalledOnce();
  });

  it("disables changing the email while verification is pending", async () => {
    const userEventInstance = userEvent.setup();
    const onVerified = vi.fn();
    const onBack = vi.fn();
    let releaseVerify: (() => void) | undefined;
    server.use(
      http.post(
        verifyEmailUrl,
        () =>
          new Promise<Response>((resolve) => {
            releaseVerify = () => resolve(HttpResponse.json(user));
          }),
      ),
    );

    renderEmailVerification(onVerified, onBack);

    await userEventInstance.click(
      screen.getByRole("textbox", { name: "Шестизначный код" }),
    );
    await userEventInstance.paste("001234");
    await userEventInstance.click(
      screen.getByRole("button", { name: "Подтвердить почту" }),
    );

    const changeEmailButton = screen.getByRole("button", {
      name: "Изменить почту",
    });
    await waitFor(() => expect(changeEmailButton).toBeDisabled());
    await userEventInstance.click(changeEmailButton);
    expect(onBack).not.toHaveBeenCalled();

    releaseVerify?.();
    await waitFor(() => expect(onVerified).toHaveBeenCalledWith(user));
  });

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

    const codeInput = screen.getByRole("textbox", {
      name: "Шестизначный код",
    });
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
    let verifyRequestBody: unknown;
    server.use(
      http.post(verifyEmailUrl, async ({ request }) => {
        requestCount += 1;
        verifyRequestBody = await request.json();
        return HttpResponse.json(user);
      }),
    );

    renderEmailVerification(onVerified);

    const codeInput = screen.getByRole("textbox", {
      name: "Шестизначный код",
    });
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
    expect(verifyRequestBody).toEqual({
      email: user.email,
      password: "example-password",
      code: "001234",
    });
    expect(toastSuccess).toHaveBeenCalledWith("Почта подтверждена", {
      duration: 5000,
      closeButton: true,
    });
  });

  it("enables resend after 60 seconds and restarts the timer after sending", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const userEventInstance = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime,
    });
    let resendRequestBody: unknown;
    server.use(
      http.post(
        `${API_URL}/api/auth/verify-email/resend`,
        async ({ request }) => {
          resendRequestBody = await request.json();
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );
    renderEmailVerification();

    const resendButton = screen.getByRole("button", {
      name: "Повторная отправка через 01:00",
    });
    expect(resendButton).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(resendButton).toHaveTextContent("Отправить код ещё раз");
    expect(resendButton).toBeEnabled();
    await userEventInstance.click(resendButton);

    await vi.waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(
        "Запрос на повторную отправку принят. Введите код из письма.",
        { duration: 5000, closeButton: true },
      ),
    );
    expect(resendRequestBody).toEqual({ email: user.email });
    expect(resendButton).toBeDisabled();
    expect(resendButton).toHaveTextContent("Повторная отправка через 01:00");
  });

  it("shows a toast if the resend request fails", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const userEventInstance = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime,
    });
    server.use(
      http.post(`${API_URL}/api/auth/verify-email/resend`, () =>
        HttpResponse.json({ message: "Server error" }, { status: 500 }),
      ),
    );

    renderEmailVerification();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await userEventInstance.click(
      screen.getByRole("button", { name: "Отправить код ещё раз" }),
    );

    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Не удалось запросить новый код. Попробуйте ещё раз позже.",
        { duration: 5000, closeButton: true },
      ),
    );
  });
});
