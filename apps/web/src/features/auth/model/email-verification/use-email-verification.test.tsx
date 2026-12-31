import type { FormEvent } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { User } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import {
  EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  emailVerificationCopy,
} from "../../config/email-verification";
import { useEmailVerification } from "./use-email-verification";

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
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: "you@company.ru",
  name: "Иван",
};

function setup(
  extraProps: {
    attempt?: number;
    onInvalidCredentials?: () => void;
    resendDelaySeconds?: number;
  } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const onVerified = vi.fn();

  const { result, rerender } = renderHook(
    ({ attempt }: { attempt?: number }) =>
      useEmailVerification({
        email: user.email,
        password: "password123",
        onVerified,
        ...extraProps,
        attempt,
      }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
      initialProps: { attempt: extraProps.attempt },
    },
  );

  return { onVerified, result, rerender };
}

function submitCode(state: ReturnType<typeof useEmailVerification>) {
  const event = {
    preventDefault: vi.fn(),
  } as unknown as FormEvent<HTMLFormElement>;

  act(() => {
    state.handleCodeChange("123456");
    state.handleSubmit(event);
  });
}

const realSetTimeout = globalThis.setTimeout;

// Доводит countdown повторной отправки до нуля: хук тикает по одну секунду,
// и между тиками React должен отрендериться — даём ему реальный macrotask,
// иначе fake timers остановятся на первом тике.
async function reachResendReady() {
  for (
    let second = 0;
    second < EMAIL_VERIFICATION_RESEND_DELAY_SECONDS;
    second += 1
  ) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });
  }
}

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("useEmailVerification", () => {
  it("при успехе зовёт onVerified с пользователем", async () => {
    server.use(http.post(verifyUrl, () => HttpResponse.json(user)));
    const { onVerified, result } = setup();

    submitCode(result.current);

    await waitFor(() => expect(onVerified).toHaveBeenCalledWith(user));
    expect(toastSuccess).toHaveBeenCalledWith(emailVerificationCopy.verified, {
      duration: 5000,
      closeButton: true,
    });
  });

  it("при invalid_code очищает код и показывает ошибку поля", async () => {
    server.use(
      http.post(verifyUrl, () =>
        HttpResponse.json(
          { statusCode: 400, errorCode: "invalid_code", message: "x" },
          { status: 400 },
        ),
      ),
    );
    const { onVerified, result } = setup();

    submitCode(result.current);

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        emailVerificationCopy.invalidCode,
        { duration: 5000, closeButton: true },
      ),
    );
    expect(result.current.code).toBe("");
    expect(result.current.fieldError).toBeUndefined();
    expect(onVerified).not.toHaveBeenCalled();
  });

  it("при code_expired показывает ошибку истёкшего кода", async () => {
    server.use(
      http.post(verifyUrl, () =>
        HttpResponse.json(
          { statusCode: 400, errorCode: "code_expired", message: "x" },
          { status: 400 },
        ),
      ),
    );
    const { result } = setup();

    submitCode(result.current);

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        emailVerificationCopy.expiredCode,
        { duration: 5000, closeButton: true },
      ),
    );
    expect(result.current.code).toBe("");
    expect(result.current.fieldError).toBeUndefined();
  });

  it("при invalid_credentials показывает тост и вызывает callback", async () => {
    server.use(
      http.post(verifyUrl, () =>
        HttpResponse.json(
          { statusCode: 401, errorCode: "invalid_credentials", message: "x" },
          { status: 401 },
        ),
      ),
    );
    const onInvalidCredentials = vi.fn();
    const { onVerified, result } = setup({ onInvalidCredentials });

    submitCode(result.current);

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        emailVerificationCopy.invalidCredentials,
        { duration: 5000, closeButton: true },
      ),
    );
    expect(onInvalidCredentials).toHaveBeenCalledOnce();
    expect(onVerified).not.toHaveBeenCalled();
  });

  it("при rate_limited на подтверждении показывает сообщение о лимите", async () => {
    server.use(
      http.post(verifyUrl, () =>
        HttpResponse.json(
          {
            statusCode: 429,
            errorCode: "rate_limited",
            message: "Too many requests. Please wait before trying again.",
          },
          { status: 429 },
        ),
      ),
    );
    const { onVerified, result } = setup();

    submitCode(result.current);

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Слишком много попыток, попробуйте позже",
        { duration: 5000, closeButton: true },
      ),
    );
    expect(result.current.code).toBe("123456");
    expect(onVerified).not.toHaveBeenCalled();
  });

  it("при сетевой ошибке показывает общий текст подтверждения", async () => {
    server.use(http.post(verifyUrl, () => HttpResponse.error()));
    const { onVerified, result } = setup();

    submitCode(result.current);

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        emailVerificationCopy.verifyError,
        { duration: 5000, closeButton: true },
      ),
    );
    expect(onVerified).not.toHaveBeenCalled();
  });

  it("повторная отправка во время countdown не делает запрос", async () => {
    let requested = false;
    server.use(
      http.post(resendUrl, () => {
        requested = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { result } = setup();

    expect(result.current.resendLabel).toBe(
      emailVerificationCopy.resendCountdown("01:00"),
    );

    await act(async () => {
      await result.current.handleResend();
    });

    expect(requested).toBe(false);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("после успешной повторной отправки показывает уведомление и перезапускает countdown", async () => {
    vi.useFakeTimers();
    server.use(
      http.post(resendUrl, () => new HttpResponse(null, { status: 204 })),
    );
    const { result } = setup();
    await reachResendReady();

    await act(async () => {
      await result.current.handleResend();
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });

    expect(toastSuccess).toHaveBeenCalledWith(
      emailVerificationCopy.resendSent,
      { duration: 5000, closeButton: true },
    );
    expect(result.current.resendLabel).toBe(
      emailVerificationCopy.resendCountdown("01:00"),
    );
    expect(result.current.code).toBe("");
  });

  it("при новой попытке подтверждает сброс countdown повторной отправки", async () => {
    vi.useFakeTimers();
    const { result, rerender } = setup();
    await reachResendReady();

    expect(result.current.isResendDisabled).toBe(false);

    rerender({ attempt: 1 });

    expect(result.current.isResendDisabled).toBe(true);
    expect(result.current.resendLabel).toBe(
      emailVerificationCopy.resendCountdown("01:00"),
    );
  });

  it("uses the configured resend delay", () => {
    const { result } = setup({ resendDelaySeconds: 0 });

    expect(result.current.isResendDisabled).toBe(false);
    expect(result.current.resendLabel).toBe(emailVerificationCopy.resend);
  });

  it("при ошибке повторной отправки показывает ошибку запроса", async () => {
    vi.useFakeTimers();
    server.use(http.post(resendUrl, () => HttpResponse.error()));
    const { result } = setup();
    await reachResendReady();

    await act(async () => {
      await result.current.handleResend();
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });

    expect(toastError).toHaveBeenCalledWith(emailVerificationCopy.resendError, {
      duration: 5000,
      closeButton: true,
    });
  });

  it("при rate_limited на повторной отправке показывает сообщение о лимите", async () => {
    vi.useFakeTimers();
    server.use(
      http.post(resendUrl, () =>
        HttpResponse.json(
          {
            statusCode: 429,
            errorCode: "rate_limited",
            message: "Too many requests. Please wait before trying again.",
          },
          { status: 429 },
        ),
      ),
    );
    const { result } = setup();
    await reachResendReady();

    await act(async () => {
      await result.current.handleResend();
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });

    expect(toastError).toHaveBeenCalledWith(
      "Слишком много попыток, попробуйте позже",
      { duration: 5000, closeButton: true },
    );
  });

  it("пока идёт проверка кода, повторная отправка заблокирована, а после её завершения снова доступна", async () => {
    vi.useFakeTimers();
    let releaseVerification: () => void = () => {};
    const verificationGate = new Promise<void>((resolve) => {
      releaseVerification = resolve;
    });
    let requested = false;

    server.use(
      http.post(verifyUrl, async () => {
        await verificationGate;
        return HttpResponse.json(user);
      }),
      http.post(resendUrl, () => {
        requested = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { onVerified, result } = setup();
    await reachResendReady();
    // Дальше идём по сети: поддельные таймеры мешают fetch и уведомлениям
    // React Query, а countdown уже на нуле и новый таймер не ставит.
    vi.useRealTimers();

    submitCode(result.current);
    await waitFor(() => expect(result.current.isVerifying).toBe(true));

    expect(result.current.isVerifying).toBe(true);
    expect(result.current.isResendDisabled).toBe(true);

    await act(async () => {
      await result.current.handleResend();
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });

    expect(requested).toBe(false);
    expect(toastSuccess).not.toHaveBeenCalled();

    await act(async () => {
      releaseVerification();
      await new Promise((resolve) => realSetTimeout(resolve, 0));
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });

    expect(onVerified).toHaveBeenCalledWith(user);
    expect(result.current.isResendDisabled).toBe(false);

    await act(async () => {
      await result.current.handleResend();
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });

    expect(requested).toBe(true);
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(
        emailVerificationCopy.resendSent,
        { duration: 5000, closeButton: true },
      ),
    );
  });
});
