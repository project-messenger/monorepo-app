import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sessionQueryKey } from "@/shared/api";
import { API_URL } from "@/shared/config";

import { useLogout } from "./use-logout";

// Ответ бэкенда подменяем через fetch: сервер MSW лежит внутри shared/api,
// и steiger не даёт импортировать его из features (fsd/no-public-api-sidestep).
function mockBackend(response: Response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
}

afterEach(() => {
  vi.restoreAllMocks();
});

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
    const fetchSpy = mockBackend(new Response(null, { status: 204 }));
    const { queryClient, result } = setup();

    await act(() => result.current.mutateAsync());

    expect(fetchSpy).toHaveBeenCalledWith(
      `${API_URL}/api/auth/logout`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(queryClient.getQueryData(["chats"])).toBeUndefined();
  });

  it("при ошибке бэкенда кэш не трогает", async () => {
    mockBackend(
      Response.json(
        { statusCode: 500, message: "Internal server error" },
        { status: 500 },
      ),
    );
    const { queryClient, result } = setup();

    await act(() => result.current.mutateAsync().catch(() => undefined));

    expect(queryClient.getQueryData(sessionQueryKey)).not.toBeNull();
    expect(queryClient.getQueryData(["chats"])).toBeDefined();
  });
});
