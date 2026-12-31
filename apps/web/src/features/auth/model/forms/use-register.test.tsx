import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { useRegister } from "./use-register";

const navigation = vi.hoisted(() => ({ pathname: "/register" }));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
}));

const registerUrl = `${API_URL}/api/auth/register`;

const registerData = {
  name: "Иван",
  email: "new@company.ru",
  password: "password123",
};

function setup() {
  const queryClient = new QueryClient();
  const onAccepted = vi.fn();

  const { result, rerender } = renderHook(() => useRegister({ onAccepted }), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

  return { onAccepted, result, rerender };
}

describe("useRegister", () => {
  beforeEach(() => {
    navigation.pathname = "/register";
  });
  it.each([200, 202])(
    "при успехе (%i) зовёт onAccepted с email и паролем",
    async (status) => {
      server.use(
        http.post(
          registerUrl,
          () =>
            new HttpResponse(JSON.stringify({ email: registerData.email }), {
              status,
            }),
        ),
      );
      const { onAccepted, result } = setup();

      await act(() => result.current.submit(registerData));

      expect(onAccepted).toHaveBeenCalledWith(
        registerData.email,
        registerData.password,
      );
      expect(result.current.isPending).toBe(false);
      expect(result.current.error).toBeUndefined();
      expect(result.current.fieldErrors).toBeUndefined();
    },
  );

  it("показывает занятый email как ошибку поля", async () => {
    server.use(
      http.post(
        registerUrl,
        () =>
          new HttpResponse(JSON.stringify({ errorCode: "email_taken" }), {
            status: 400,
          }),
      ),
    );
    const { onAccepted, result } = setup();

    await act(() => result.current.submit(registerData));

    expect(result.current.fieldErrors).toEqual({
      email: "Этот email уже занят",
    });
    expect(result.current.error).toBeUndefined();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("переводит ошибку валидации поля email в русский текст", async () => {
    server.use(
      http.post(
        registerUrl,
        () =>
          new HttpResponse(
            JSON.stringify({
              errorCode: "validation_failed",
              errors: [{ path: ["email"], code: "invalid_format" }],
            }),
            { status: 400 },
          ),
      ),
    );
    const { onAccepted, result } = setup();

    await act(() => result.current.submit(registerData));

    expect(result.current.fieldErrors).toEqual({ email: "Некорректный email" });
    expect(result.current.error).toBeUndefined();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("при ошибке не ApiError показывает текст про сеть", async () => {
    server.use(http.post(registerUrl, () => HttpResponse.error()));
    const { onAccepted, result } = setup();

    await act(() => result.current.submit(registerData));

    expect(result.current.error).toBe("Нет сети, попробуйте позже");
    expect(result.current.fieldErrors).toBeUndefined();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("clearError сбрасывает ошибку статуса", async () => {
    server.use(
      http.post(registerUrl, () =>
        HttpResponse.json({ message: "server error" }, { status: 500 }),
      ),
    );
    const { onAccepted, result } = setup();

    await act(() => result.current.submit(registerData));
    expect(result.current.error).toBeDefined();

    act(() => result.current.clearError());

    expect(result.current.error).toBeUndefined();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("не записывает ошибку поля позднего ответа после сброса формы", async () => {
    let releaseResponse: (() => void) | undefined;
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    let markRequestStarted: (() => void) | undefined;
    const requestStarted = new Promise<void>((resolve) => {
      markRequestStarted = resolve;
    });
    server.use(
      http.post(registerUrl, async () => {
        markRequestStarted?.();
        await responseGate;
        return new HttpResponse(JSON.stringify({ errorCode: "email_taken" }), {
          status: 400,
        });
      }),
    );
    const { onAccepted, result, rerender } = setup();

    let submitPromise = Promise.resolve();
    act(() => {
      submitPromise = result.current.submit(registerData);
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
    expect(onAccepted).not.toHaveBeenCalled();
  });
});
