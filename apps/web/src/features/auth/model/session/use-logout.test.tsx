import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, sessionQueryKey } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

import { clearSession } from "./handle-expired-session";
import { loginRedirectTarget } from "./logout-redirect";
import { useLogout } from "./use-logout";
import { supersedePendingSessionClear } from "./session-version";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

// По умолчанию очистка сессии настоящая; в отдельных тестах подменяем один вызов.
vi.mock("./handle-expired-session", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./handle-expired-session")>();
  return {
    clearSession: vi.fn((...args: Parameters<typeof actual.clearSession>) =>
      actual.clearSession(...args),
    ),
    handleExpiredSession: vi.fn(
      (...args: Parameters<typeof actual.handleExpiredSession>) =>
        actual.handleExpiredSession(...args),
    ),
  };
});

const logoutUrl = `${API_URL}/api/auth/logout`;

beforeEach(() => {
  replace.mockReset();
  vi.mocked(clearSession).mockClear();
});

function setup(options?: Parameters<typeof useLogout>[0]) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(sessionQueryKey, {
    id: "6f1c1c3e-0000-4000-8000-000000000000",
    email: "you@company.ru",
    name: "Иван",
  });
  queryClient.setQueryData(["chats"], [{ id: 1, title: "Секретный чат" }]);

  const { result } = renderHook(() => useLogout(options), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  return { queryClient, replace, result };
}

describe("useLogout", () => {
  it("обнуляет сессию и стирает данные прошлого пользователя", async () => {
    // Обработчик только на POST: другой метод или адрес MSW не пропустит (строгий режим).
    let called = false;
    server.use(
      http.post(logoutUrl, () => {
        called = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { queryClient, replace, result } = setup();

    await act(() => result.current.mutateAsync());

    expect(called).toBe(true);
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(queryClient.getQueryData(["chats"])).toBeUndefined();
    // Переход делает текущий guard/overview, а не сам mutation hook.
    expect(replace).not.toHaveBeenCalled();
    expect(clearSession).toHaveBeenCalledWith(queryClient, {
      explicitLogout: true,
    });
    expect(loginRedirectTarget(queryClient, "/overview")).toBe(ROUTES.LOGIN);
  });

  it("после выхода с redirectTo уводит на указанный адрес, а не на вход", async () => {
    server.use(
      http.post(logoutUrl, () => new HttpResponse(null, { status: 204 })),
    );
    const { queryClient, replace, result } = setup({
      redirectTo: "/invite/test-token",
    });

    await act(() => result.current.mutateAsync());

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/invite/test-token");
    expect(loginRedirectTarget(queryClient, "/overview")).toBe(
      "/login?returnTo=%2Foverview",
    );
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(queryClient.getQueryData(["chats"])).toBeUndefined();
  });

  it("при ошибке бэкенда кэш не трогает", async () => {
    server.use(
      http.post(logoutUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );
    const { queryClient, replace, result } = setup();

    await act(() => result.current.mutateAsync().catch(() => undefined));

    expect(queryClient.getQueryData(sessionQueryKey)).not.toBeNull();
    expect(queryClient.getQueryData(["chats"])).toBeDefined();
    expect(replace).not.toHaveBeenCalled();
  });

  it("при 401 чистит сессию и кэш и редиректит на вход", async () => {
    server.use(
      http.post(logoutUrl, () => new HttpResponse(null, { status: 401 })),
    );
    const { queryClient, replace, result } = setup();

    await act(() => result.current.mutateAsync().catch(() => undefined));

    expect(replace).not.toHaveBeenCalled();
    expect(loginRedirectTarget(queryClient, "/overview")).toBe(ROUTES.LOGIN);
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(queryClient.getQueryData(["chats"])).toBeUndefined();
  });

  it("mutateAsync ждёт завершения очистки сессии", async () => {
    server.use(
      http.post(logoutUrl, () => new HttpResponse(null, { status: 204 })),
    );
    let resolveCleanup: (cleared: boolean) => void = () => undefined;
    const cleanup = new Promise<boolean>((resolve) => {
      resolveCleanup = resolve;
    });
    vi.mocked(clearSession).mockImplementationOnce(() => cleanup);
    const { result } = setup();

    let settled = false;
    let promise: Promise<void> | undefined;
    await act(async () => {
      promise = result.current.mutateAsync().then(() => {
        settled = true;
      });
      await waitFor(() => expect(clearSession).toHaveBeenCalledTimes(1));
    });
    expect(settled).toBe(false);

    await act(async () => {
      resolveCleanup(true);
      await promise;
    });
    expect(settled).toBe(true);
  });

  it("при 401 mutateAsync отклоняется после завершения очистки сессии", async () => {
    server.use(
      http.post(logoutUrl, () => new HttpResponse(null, { status: 401 })),
    );
    let resolveCleanup: (cleared: boolean) => void = () => undefined;
    const cleanup = new Promise<boolean>((resolve) => {
      resolveCleanup = resolve;
    });
    vi.mocked(clearSession).mockImplementationOnce(() => cleanup);
    const { result } = setup();

    let settled = false;
    let error: unknown;
    let promise: Promise<void> | undefined;
    await act(async () => {
      promise = result.current
        .mutateAsync()
        .catch((caught) => {
          error = caught;
        })
        .then(() => {
          settled = true;
        });
      await waitFor(() => expect(clearSession).toHaveBeenCalledTimes(1));
    });
    expect(settled).toBe(false);

    await act(async () => {
      resolveCleanup(true);
      await promise;
    });
    expect(settled).toBe(true);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
  });

  it.each([204, 401])(
    "не позволяет recovery отменить выход с redirectTo после HTTP %s",
    async (status) => {
      server.use(
        http.post(logoutUrl, () => new HttpResponse(null, { status })),
      );

      const { queryClient, replace, result } = setup({
        redirectTo: "/invite/test-token",
      });

      const cleanup = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const cancelQueries = queryClient.cancelQueries.bind(queryClient);

      const spy = vi
        .spyOn(queryClient, "cancelQueries")
        .mockImplementation(async (filters, options) => {
          if (filters?.predicate) {
            started.resolve();
            await cleanup.promise;
          }

          return cancelQueries(filters, options);
        });

      try {
        await act(async () => {
          const logout = result.current
            .mutateAsync()
            .catch((error: unknown) => {
              if (!(error instanceof ApiError && error.status === 401)) {
                throw error;
              }
            });

          await started.promise;
          supersedePendingSessionClear(queryClient);
          cleanup.resolve();
          await logout;
        });

        expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
        expect(queryClient.getQueryData(["chats"])).toBeUndefined();
        expect(replace).toHaveBeenCalledExactlyOnceWith("/invite/test-token");
        expect(loginRedirectTarget(queryClient, "/overview")).toBe(
          "/login?returnTo=%2Foverview",
        );
      } finally {
        cleanup.resolve();
        spy.mockRestore();
      }
    },
  );
});
