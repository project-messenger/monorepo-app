import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { sessionQueryKey } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { useLogout } from "./use-logout";

const logoutUrl = `${API_URL}/api/auth/logout`;

function setup() {
  const queryClient = new QueryClient();
  queryClient.setQueryData(sessionQueryKey, {
    id: "6f1c1c3e-0000-4000-8000-000000000000",
    email: "you@company.ru",
    name: "Иван",
  });
  queryClient.setQueryData(["chats"], [{ id: 1, title: "Секретный чат" }]);

  const { result } = renderHook(() => useLogout(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  return { queryClient, result };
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
    const { queryClient, result } = setup();

    await act(() => result.current.mutateAsync());

    expect(called).toBe(true);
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
    const { queryClient, result } = setup();

    await act(() => result.current.mutateAsync().catch(() => undefined));

    expect(queryClient.getQueryData(sessionQueryKey)).not.toBeNull();
    expect(queryClient.getQueryData(["chats"])).toBeDefined();
  });
});
