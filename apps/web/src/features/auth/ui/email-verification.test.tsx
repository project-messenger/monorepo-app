import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { User } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import {
  EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  emailVerificationCopy,
} from "../config/email-verification";
import { useEmailVerification } from "../model/use-email-verification";
import { EmailVerification } from "./email-verification";

const { toastError, toastSuccess } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

const verifyUrl = `${API_URL}/api/auth/verify-email`;
const resendUrl = `${API_URL}/api/auth/verify-email/resend`;

const user: User = {
  id: "7f1c3a52-9a0e-4b3a-8f53-2a5f2b6f1e10",
  email: "anna@orbital.team",
  name: "Анна Смирнова",
};

const realSetTimeout = globalThis.setTimeout;

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

function VerificationHarness(props: {
  onVerified: (user: User) => void;
  onBack: () => void;
  attempt?: number;
}) {
  const { onVerified, onBack, attempt = 0 } = props;

  const state = useEmailVerification({
    email: user.email,
    password: "example-password",
    onVerified,
    onInvalidCredentials: onBack,
    attempt,
  });

  return (
    <EmailVerification email={user.email} state={state} onBack={onBack} />
  );
}

function renderVerification(
  onVerified = vi.fn(),
  onBack = vi.fn(),
  attempt = 0,
) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });

  return {
    onVerified,
    onBack,
    ...render(
      <QueryClientProvider client={queryClient}>
        <VerificationHarness
          onVerified={onVerified}
          onBack={onBack}
          attempt={attempt}
        />
      </QueryClientProvider>,
    ),
  };
}

function VerificationFlowHarness(props: {
  onVerified: (user: User) => void;
  onBack: () => void;
}) {
  const { onVerified, onBack } = props;
  const [attempt, setAttempt] = useState(0);
  const [showVerification, setShowVerification] = useState(false);

  const state = useEmailVerification({
    email: user.email,
    password: "example-password",
    onVerified,
    onInvalidCredentials: onBack,
    attempt,
  });

  if (!showVerification) {
    return (
      <button
        type="button"
        onClick={() => {
          setAttempt((currentAttempt) => currentAttempt + 1);
          setShowVerification(true);
        }}
      >
        Перейти к подтверждению
      </button>
    );
  }

  return (
    <EmailVerification email={user.email} state={state} onBack={onBack} />
  );
}

async function reachResendReady() {
  for (
    let second = 0;
    second < EMAIL_VERIFICATION_RESEND_DELAY_SECONDS;
    second += 1
  ) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await new Promise<void>((resolve) => realSetTimeout(resolve, 0));
    });
  }
}

describe("EmailVerification", () => {
  it("shows invalid_code as a toast and clears the code", async () => {
    const userEventInstance = userEvent.setup();

    server.use(
      http.post(verifyUrl, () =>
        HttpResponse.json(
          { errorCode: "invalid_code", message: "Invalid code" },
          { status: 400 },
        ),
      ),
    );

    renderVerification();

    const codeInput = screen.getByRole("textbox", {
      name: emailVerificationCopy.codeLabel,
    });

    await userEventInstance.click(codeInput);
    await userEventInstance.paste("001234");
    await userEventInstance.click(
      screen.getByRole("button", { name: emailVerificationCopy.submit }),
    );

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        emailVerificationCopy.invalidCode,
        { duration: 5000, closeButton: true },
      ),
    );

    expect(codeInput).toHaveValue("");
  });

  it("shows code_expired as a toast while resend is in cooldown", async () => {
    const userEventInstance = userEvent.setup();

    server.use(
      http.post(verifyUrl, () =>
        HttpResponse.json(
          { errorCode: "code_expired", message: "Code expired" },
          { status: 400 },
        ),
      ),
    );

    renderVerification();

    await userEventInstance.click(
      screen.getByRole("textbox", { name: emailVerificationCopy.codeLabel }),
    );
    await userEventInstance.paste("001234");
    await userEventInstance.click(
      screen.getByRole("button", { name: emailVerificationCopy.submit }),
    );

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        emailVerificationCopy.expiredCode,
        { duration: 5000, closeButton: true },
      ),
    );

    expect(
      screen.getByRole("button", { name: /^Повторная отправка/ }),
    ).toBeDisabled();
  });

  it("shows invalid_credentials as a toast and returns to the form", async () => {
    const userEventInstance = userEvent.setup();
    const onBack = vi.fn();

    server.use(
      http.post(verifyUrl, () =>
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

    renderVerification(vi.fn(), onBack);

    await userEventInstance.click(
      screen.getByRole("textbox", { name: emailVerificationCopy.codeLabel }),
    );
    await userEventInstance.paste("001234");
    await userEventInstance.click(
      screen.getByRole("button", { name: emailVerificationCopy.submit }),
    );

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        emailVerificationCopy.invalidCredentials,
        { duration: 5000, closeButton: true },
      ),
    );

    expect(onBack).toHaveBeenCalledOnce();
  });

  it("returns to the form when the user chooses to change the email", async () => {
    const userEventInstance = userEvent.setup();
    const onBack = vi.fn();

    renderVerification(vi.fn(), onBack);

    await userEventInstance.click(
      screen.getByRole("button", { name: emailVerificationCopy.changeEmail }),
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
        verifyUrl,
        () =>
          new Promise<Response>((resolve) => {
            releaseVerify = () => resolve(HttpResponse.json(user));
          }),
      ),
    );

    renderVerification(onVerified, onBack);

    await userEventInstance.click(
      screen.getByRole("textbox", { name: emailVerificationCopy.codeLabel }),
    );
    await userEventInstance.paste("001234");
    await userEventInstance.click(
      screen.getByRole("button", { name: emailVerificationCopy.submit }),
    );

    const changeEmailButton = screen.getByRole("button", {
      name: emailVerificationCopy.changeEmail,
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
      http.post(verifyUrl, () => {
        requestCount += 1;
        return HttpResponse.json(user);
      }),
    );

    renderVerification(onVerified);

    const codeInput = screen.getByRole("textbox", {
      name: emailVerificationCopy.codeLabel,
    });
    const submitButton = screen.getByRole("button", {
      name: emailVerificationCopy.submit,
    });

    await userEventInstance.click(codeInput);
    await userEventInstance.paste("1234567");

    expect(
      await screen.findByText(emailVerificationCopy.codeLengthError),
    ).toBeInTheDocument();
    expect(codeInput).toHaveValue("");
    expect(submitButton).toBeDisabled();
    expect(requestCount).toBe(0);
    expect(onVerified).not.toHaveBeenCalled();
  });

  it("waits for the button click and sends the code with leading zeros", async () => {
    const userEventInstance = userEvent.setup();
    const onVerified = vi.fn();
    let requestCount = 0;
    let verifyRequestBody: unknown;

    server.use(
      http.post(verifyUrl, async ({ request }) => {
        requestCount += 1;
        verifyRequestBody = await request.json();
        return HttpResponse.json(user);
      }),
    );

    renderVerification(onVerified);

    const codeInput = screen.getByRole("textbox", {
      name: emailVerificationCopy.codeLabel,
    });
    const submitButton = screen.getByRole("button", {
      name: emailVerificationCopy.submit,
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
    expect(toastSuccess).toHaveBeenCalledWith(
      emailVerificationCopy.verified,
      { duration: 5000, closeButton: true },
    );
  });

  it("resets the resend timer when a new verification attempt begins", async () => {
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });

    const userEventInstance = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime,
    });
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <VerificationFlowHarness
          onVerified={vi.fn()}
          onBack={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await reachResendReady();

    await userEventInstance.click(
      screen.getByRole("button", { name: "Перейти к подтверждению" }),
    );

    const resendButton = await screen.findByRole("button", {
      name: /^Повторная отправка/,
    });

    expect(resendButton).toHaveTextContent("01:00");
    expect(resendButton).toBeDisabled();
  });

  it("ignores a verification response from a previous attempt", async () => {
    const userEventInstance = userEvent.setup();
    const onVerified = vi.fn();
    const onBack = vi.fn();
    let releaseVerify: (() => void) | undefined;

    server.use(
      http.post(
        verifyUrl,
        () =>
          new Promise<Response>((resolve) => {
            releaseVerify = () => resolve(HttpResponse.json(user));
          }),
      ),
    );

    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });

    const view = render(
      <QueryClientProvider client={queryClient}>
        <VerificationHarness
          onVerified={onVerified}
          onBack={onBack}
          attempt={0}
        />
      </QueryClientProvider>,
    );

    await userEventInstance.click(
      screen.getByRole("textbox", { name: emailVerificationCopy.codeLabel }),
    );
    await userEventInstance.paste("001234");
    await userEventInstance.click(
      screen.getByRole("button", { name: emailVerificationCopy.submit }),
    );

    await waitFor(() =>
      expect(
        screen.getByRole("textbox", {
          name: emailVerificationCopy.codeLabel,
        }),
      ).toBeDisabled(),
    );

    view.rerender(
      <QueryClientProvider client={queryClient}>
        <VerificationHarness
          onVerified={onVerified}
          onBack={onBack}
          attempt={1}
        />
      </QueryClientProvider>,
    );

    releaseVerify?.();
    await waitFor(() => expect(onVerified).not.toHaveBeenCalled());
  });

  it("resends the code with only the email and restarts the timer", async () => {
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });

    const userEventInstance = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime,
    });
    let resendRequestBody: unknown;

    server.use(
      http.post(resendUrl, async ({ request }) => {
        resendRequestBody = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderVerification();

    await reachResendReady();

    const resendButton = screen.getByRole("button", {
      name: emailVerificationCopy.resend,
    });
    expect(resendButton).toBeEnabled();

    await act(async () => {
      await userEventInstance.click(resendButton);
      await new Promise<void>((resolve) => realSetTimeout(resolve, 0));
    });

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(
        emailVerificationCopy.resendSent,
        { duration: 5000, closeButton: true },
      ),
    );

    expect(resendRequestBody).toEqual({ email: user.email });
    expect(resendButton).toBeDisabled();
    expect(resendButton).toHaveTextContent("01:00");
  });

  it("shows a toast if the resend request fails", async () => {
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });

    const userEventInstance = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime,
    });

    server.use(
      http.post(resendUrl, () =>
        HttpResponse.json({ message: "Server error" }, { status: 500 }),
      ),
    );

    renderVerification();
    await reachResendReady();

    await userEventInstance.click(
      screen.getByRole("button", { name: emailVerificationCopy.resend }),
    );

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        emailVerificationCopy.resendError,
        { duration: 5000, closeButton: true },
      ),
    );
  });
});