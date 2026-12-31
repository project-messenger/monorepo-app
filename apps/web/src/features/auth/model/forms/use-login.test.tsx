import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { useLogin } from "./use-login";

const navigation = vi.hoisted(() => ({ pathname: "/login" }));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
}));

const loginUrl = `${API_URL}/api/auth/login`;

const loginData = {
  email: "you@company.ru",
  password: "password123",
};

const user = {
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: loginData.email,
  name: "Иван",
};

function setup() {
  const queryClient = new QueryClient();
  const onAuthenticated = vi.fn();
  const onEmailNotVerified = vi.fn();

  const { result, rerender } = renderHook(
    () => useLogin({ onAuthenticated, onEmailNotVerified }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    },
  );

  return { onAuthenticated, onEmailNotVerified, result, rerender };
}

describe("useLogin", () => {
  beforeEach(() => {
    navigation.pathname = "/login";
  });
  it("при успехе зовёт onAuthenticated с пользователем из ответа", async () => {
    server.use(
      http.post(
        loginUrl,
        () => new HttpResponse(JSON.stringify(user), { status: 200 }),
      ),
    );
    const { onAuthenticated, onEmailNotVerified, result } = setup();

    await act(() => result.current.submit(loginData));

    expect(onAuthenticated).toHaveBeenCalledWith(user);
    expect(onEmailNotVerified).not.toHaveBeenCalled();
    expect(result.current.isPending).toBe(false);
    expect(result.current.error).toBeUndefined();
    expect(result.current.fieldErrors).toBeUndefined();
  });

  it("показывает неверные учётные данные как ошибку формы", async () => {
    server.use(
      http.post(
        loginUrl,
        () =>
          new HttpResponse(
            JSON.stringify({
              statusCode: 401,
              errorCode: "invalid_credentials",
            }),
            { status: 401 },
          ),
      ),
    );
    const { onAuthenticated, onEmailNotVerified, result } = setup();

    await act(() => result.current.submit(loginData));

    expect(result.current.error).toBe("Неверный email или пароль");
    expect(result.current.fieldErrors).toBeUndefined();
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(onEmailNotVerified).not.toHaveBeenCalled();
  });

  it("неподтверждённый email — переход на подтверждение, а не ошибка", async () => {
    server.use(
      http.post(
        loginUrl,
        () =>
          new HttpResponse(
            JSON.stringify({
              statusCode: 403,
              errorCode: "email_not_verified",
            }),
            { status: 403 },
          ),
      ),
    );
    const { onAuthenticated, onEmailNotVerified, result } = setup();

    await act(() => result.current.submit(loginData));

    expect(onEmailNotVerified).toHaveBeenCalledWith(
      loginData.email,
      loginData.password,
    );
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(result.current.error).toBeUndefined();
    expect(result.current.fieldErrors).toBeUndefined();
  });

  it("переводит ошибку валидации поля password в русский текст", async () => {
    server.use(
      http.post(
        loginUrl,
        () =>
          new HttpResponse(
            JSON.stringify({
              errorCode: "validation_failed",
              errors: [{ path: ["password"], code: "invalid_format" }],
            }),
            { status: 400 },
          ),
      ),
    );
    const { onAuthenticated, onEmailNotVerified, result } = setup();

    await act(() => result.current.submit(loginData));

    expect(result.current.fieldErrors).toEqual({
      password: "Пароль: неверный формат",
    });
    expect(result.current.error).toBeUndefined();
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(onEmailNotVerified).not.toHaveBeenCalled();
  });

  it("при ошибке не ApiError показывает текст про сеть", async () => {
    server.use(http.post(loginUrl, () => HttpResponse.error()));
    const { onAuthenticated, onEmailNotVerified, result } = setup();

    await act(() => result.current.submit(loginData));

    expect(result.current.error).toBe("Нет сети, попробуйте позже");
    expect(result.current.fieldErrors).toBeUndefined();
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(onEmailNotVerified).not.toHaveBeenCalled();
  });

  it("clearError сбрасывает ошибку статуса", async () => {
    server.use(
      http.post(loginUrl, () =>
        HttpResponse.json({ message: "server error" }, { status: 500 }),
      ),
    );
    const { onAuthenticated, onEmailNotVerified, result } = setup();

    await act(() => result.current.submit(loginData));
    expect(result.current.error).toBeDefined();

    act(() => result.current.clearError());

    expect(result.current.error).toBeUndefined();
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(onEmailNotVerified).not.toHaveBeenCalled();
  });

  it.each([
    [401, "invalid_credentials"],
    [403, "email_not_verified"],
  ])(
    "отбрасывает поздний ответ %s после сброса формы",
    async (status, errorCode) => {
      let releaseResponse: (() => void) | undefined;
      const responseGate = new Promise<void>((resolve) => {
        releaseResponse = resolve;
      });
      let markRequestStarted: (() => void) | undefined;
      const requestStarted = new Promise<void>((resolve) => {
        markRequestStarted = resolve;
      });
      server.use(
        http.post(loginUrl, async () => {
          markRequestStarted?.();
          await responseGate;
          return new HttpResponse(
            JSON.stringify({ statusCode: status, errorCode }),
            {
              status,
            },
          );
        }),
      );
      const { onAuthenticated, onEmailNotVerified, result, rerender } = setup();

      let submitPromise = Promise.resolve();
      act(() => {
        submitPromise = result.current.submit(loginData);
      });
      await requestStarted;

      navigation.pathname = "/";
      act(() => rerender());
      await act(async () => {
        releaseResponse?.();
        await submitPromise;
      });

      expect(result.current.error).toBeUndefined();
      expect(result.current.fieldErrors).toBeUndefined();
      expect(onAuthenticated).not.toHaveBeenCalled();
      expect(onEmailNotVerified).not.toHaveBeenCalled();
    },
  );
});
