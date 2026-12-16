import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sessionQueryKey } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

import { loginRedirectTarget } from "./logout-redirect";
import { useLogout } from "./use-logout";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

const logoutUrl = `${API_URL}/api/auth/logout`;

beforeEach(() => {
  replace.mockReset();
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
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN);
    expect(loginRedirectTarget("/overview")).toBe(ROUTES.LOGIN);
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
    expect(loginRedirectTarget("/overview")).toBe(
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

    expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN);
    expect(loginRedirectTarget("/overview")).toBe(ROUTES.LOGIN);
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(queryClient.getQueryData(["chats"])).toBeUndefined();
  });
});
