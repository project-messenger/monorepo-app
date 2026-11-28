import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { API_URL } from "@/shared/config";

import { useAuthControllerMe } from "./generated/auth/auth";
import { ApiError } from "./http";
import { server } from "./mocks/node";
import { useSession } from "./use-session";

const meUrl = `${API_URL}/api/auth/me`;

function renderSession() {
  const queryClient = new QueryClient();
  return renderHook(() => useSession(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

describe("useSession", () => {
  it("возвращает пользователя, если сессия есть", async () => {
    const user = {
      id: "7f1c3a52-9a0e-4b3a-8f53-2a5f2b6f1e10",
      email: "you@company.ru",
      name: "Иван",
    };
    server.use(http.get(meUrl, () => HttpResponse.json(user)));

    const { result } = renderSession();

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(user);
  });

  it("на 401 возвращает null, а не ошибку", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );

    const { result } = renderSession();

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it("отдаёт ошибку, если ответ не совпадает с UserSchema", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json({ id: "not-a-uuid" })));

    const { result } = renderSession();

    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("не делит кэш с useAuthControllerMe: его 401-ошибка не ломает сессию", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { result } = renderHook(
      () => ({ session: useSession(), me: useAuthControllerMe() }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      },
    );

    await waitFor(() => expect(result.current.me.isError).toBe(true));
    expect(result.current.session.isSuccess).toBe(true);
    expect(result.current.session.data).toBeNull();
  });

  it("остальные ошибки отдаёт в error", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );

    const { result } = renderSession();

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect(result.current.error).toMatchObject({ status: 500 });
  });
});
