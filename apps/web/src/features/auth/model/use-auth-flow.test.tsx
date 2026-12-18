import { Activity, type FormEvent } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sessionQueryKey, type User } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

import { EMAIL_VERIFICATION_RESEND_DELAY_SECONDS } from "../config/email-verification";
import { useAuthFlow } from "./use-auth-flow";

const workspacesUrl = `${API_URL}/api/workspaces`;
const verifyEmailUrl = `${API_URL}/api/auth/verify-email`;
const resendEmailUrl = `${API_URL}/api/auth/verify-email/resend`;

const user: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: "you@company.ru",
  name: "Иван",
};

const push = vi.fn();
const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));

vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

function setup(options?: { returnTo?: string | null }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const { result } = renderHook(() => useAuthFlow(options), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

  return { queryClient, result };
}

function submitVerificationCode(
  verification: ReturnType<typeof useAuthFlow>["verification"],
) {
  const event = {
    preventDefault: vi.fn(),
  } as unknown as FormEvent<HTMLFormElement>;

  act(() => {
    verification.handleCodeChange("123456");
    verification.handleSubmit(event);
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

beforeEach(() => {
  push.mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("useAuthFlow", () => {
  it("начинается с формы регистрации", () => {
    const { result } = setup();

    expect(result.current.step).toBe("form");
    expect(result.current.email).toBe("");
    expect(result.current.password).toBe("");
  });

  it("после onAccepted переходит к подтверждению и запоминает email и пароль", () => {
    const { result } = setup();

    act(() => result.current.handleAccepted("new@company.ru", "password123"));

    expect(result.current.step).toBe("verification");
    expect(result.current.email).toBe("new@company.ru");
    expect(result.current.password).toBe("password123");
    expect(result.current.initialValues).toEqual({
      email: "new@company.ru",
      password: "password123",
    });
  });

  it("при скрытии страницы сбрасывает шаг и введённые данные", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    let flow!: ReturnType<typeof useAuthFlow>;

    function Probe() {
      flow = useAuthFlow();
      return null;
    }

    const tree = (mode: "visible" | "hidden") => (
      <QueryClientProvider client={queryClient}>
        <Activity mode={mode}>
          <Probe />
        </Activity>
      </QueryClientProvider>
    );

    const { rerender } = render(tree("visible"));

    act(() => flow.handleAccepted("new@company.ru", "password123"));
    expect(flow.step).toBe("verification");

    rerender(tree("hidden"));

    expect(flow.step).toBe("form");
    expect(flow.email).toBe("");
    expect(flow.password).toBe("");
  });

  it("после handleBack возвращается к форме с сохранёнными значениями", () => {
    const { result } = setup();

    act(() => result.current.handleAccepted("new@company.ru", "password123"));
    act(() => result.current.handleBack());

    expect(result.current.step).toBe("form");
    expect(result.current.initialValues).toEqual({
      email: "new@company.ru",
      password: "password123",
    });
  });

  it("во время проверки кода handleBack не возвращает к форме, а после проверки работает", async () => {
    let resolveVerification: (() => void) | undefined;
    const verificationFinished = new Promise<void>((resolve) => {
      resolveVerification = resolve;
    });

    server.use(
      http.post(verifyEmailUrl, async () => {
        await verificationFinished;
        return HttpResponse.json(
          { message: "Internal server error" },
          { status: 500 },
        );
      }),
    );

    const { result } = setup();

    act(() => result.current.handleAccepted("new@company.ru", "password123"));
    submitVerificationCode(result.current.verification);

    await waitFor(() => expect(result.current.isVerifying).toBe(true));

    act(() => result.current.handleBack());

    expect(result.current.step).toBe("verification");

    resolveVerification?.();

    await waitFor(() => expect(result.current.isVerifying).toBe(false));

    act(() => result.current.handleBack());

    expect(result.current.step).toBe("form");
  });

  it("после ошибки проверки новая попытка с другим email начинается с чистого состояния", async () => {
    server.use(
      http.post(verifyEmailUrl, () =>
        HttpResponse.json(
          { message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );

    const { result } = setup();

    act(() => result.current.handleAccepted("new@company.ru", "password123"));
    submitVerificationCode(result.current.verification);

    await waitFor(() => expect(toastError).toHaveBeenCalled());

    act(() => result.current.handleBack());
    act(() =>
      result.current.handleEmailNotVerified(
        "another@company.ru",
        "password123",
      ),
    );

    expect(result.current.email).toBe("another@company.ru");
    expect(result.current.verification.code).toBe("");
  });

  it("во время повторной отправки кода handleBack не возвращает к форме, а после отправки работает", async () => {
    let resolveResend: (() => void) | undefined;
    const resendFinished = new Promise<void>((resolve) => {
      resolveResend = resolve;
    });

    server.use(
      http.post(resendEmailUrl, async () => {
        await resendFinished;
        return HttpResponse.json({});
      }),
    );

    vi.useFakeTimers();
    const { result } = setup();

    act(() => result.current.handleAccepted("new@company.ru", "password123"));
    // Новая попытка начинается с 60-секундного countdown повторной отправки:
    // без этого handleResend заблокирован и isResending останется false.
    await reachResendReady();
    // Дальше идём по сети на реальных таймерах: поддельные таймеры мешают
    // fetch и уведомлениям React Query, а countdown уже на нуле.
    vi.useRealTimers();

    act(() => {
      void result.current.verification.handleResend();
    });

    await waitFor(() =>
      expect(result.current.verification.isResending).toBe(true),
    );

    act(() => result.current.handleBack());

    expect(result.current.step).toBe("verification");

    resolveResend?.();

    await waitFor(() =>
      expect(result.current.verification.isResending).toBe(false),
    );

    act(() => result.current.handleBack());

    expect(result.current.step).toBe("form");
  });

  it("при 401 invalid_credentials проверка кода возвращает к форме", async () => {
    server.use(
      http.post(verifyEmailUrl, () =>
        HttpResponse.json(
          { statusCode: 401, errorCode: "invalid_credentials", message: "x" },
          { status: 401 },
        ),
      ),
    );

    const { result } = setup();

    act(() => result.current.handleAccepted("new@company.ru", "password123"));
    submitVerificationCode(result.current.verification);

    await waitFor(() => expect(result.current.step).toBe("form"));
  });

  it("после handleVerified завершает вход: сессия в кэше и переход на создание пространства", async () => {
    server.use(http.get(workspacesUrl, () => HttpResponse.json([])));
    const { queryClient, result } = setup();

    await act(() => result.current.handleVerified(user));

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(ROUTES.CREATE_WORKSPACE),
    );
  });

  it("после handleAuthenticated с returnTo возвращает на исходную страницу", async () => {
    server.use(http.get(workspacesUrl, () => HttpResponse.json([])));
    const { queryClient, result } = setup({ returnTo: "/abc/members" });

    await act(() => result.current.handleAuthenticated(user));

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/abc/members"));
  });

  it("после handleVerified с returnTo возвращает на исходную страницу", async () => {
    server.use(http.get(workspacesUrl, () => HttpResponse.json([])));
    const { queryClient, result } = setup({ returnTo: "/abc/members" });

    await act(() => result.current.handleVerified(user));

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/abc/members"));
  });

  it("после onEmailNotVerified переходит к подтверждению", () => {
    const { result } = setup();

    act(() =>
      result.current.handleEmailNotVerified("you@company.ru", "password123"),
    );

    expect(result.current.step).toBe("verification");
    expect(result.current.email).toBe("you@company.ru");
    expect(result.current.password).toBe("password123");
  });

  it("после handleAuthenticated завершает вход без экрана подтверждения", async () => {
    server.use(http.get(workspacesUrl, () => HttpResponse.json([])));
    const { queryClient, result } = setup();

    await act(() => result.current.handleAuthenticated(user));

    expect(result.current.step).toBe("form");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(ROUTES.CREATE_WORKSPACE),
    );
  });
});
