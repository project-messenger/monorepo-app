import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { sessionQueryKey, type User } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { handleExpiredSession } from "./handle-expired-session";

describe("handleExpiredSession", () => {
  it("стирает приватный кэш, обнуляет сессию и уводит на страницу входа", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(sessionQueryKey, {
      id: "6f1c1c3e-0000-4000-8000-000000000000",
      email: "you@company.ru",
      name: "Иван",
    });
    queryClient.setQueryData(
      ["workspaces"],
      [{ id: "6f1c1c3e-0000-4000-8000-000000000001", name: "Orbital" }],
    );

    const replace = vi.fn();
    await handleExpiredSession(queryClient, { replace });

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN);
    expect(queryClient.getQueryData(["workspaces"])).toBeUndefined();
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
  });

  it("уводит на переданный redirectTo вместо страницы входа", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(sessionQueryKey, {
      id: "6f1c1c3e-0000-4000-8000-000000000000",
      email: "you@company.ru",
      name: "Иван",
    });

    const replace = vi.fn();
    await handleExpiredSession(queryClient, { replace }, "/invite/test-token");

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/invite/test-token");
    expect(replace).not.toHaveBeenCalledWith(ROUTES.LOGIN);
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
  });

  it("поздний ответ /api/auth/me не воскрешает истёкшую сессию", async () => {
    const queryClient = new QueryClient();
    let resolveMe!: (user: User) => void;
    const mePromise = new Promise<User>((resolve) => {
      resolveMe = resolve;
    });
    // Запущенный запрос /api/auth/me, который ещё не ответил.
    const meRequest = queryClient.fetchQuery({
      queryKey: sessionQueryKey,
      queryFn: () => mePromise,
    });

    const replace = vi.fn();
    await handleExpiredSession(queryClient, { replace });
    // Ответ наконец пришёл: кэш уже обнулён и запрос отменён — данные не пишутся.
    resolveMe({
      id: "6f1c1c3e-0000-4000-8000-000000000000",
      email: "you@company.ru",
      name: "Иван",
    });
    await meRequest.catch(() => undefined);
    await Promise.resolve();

    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN);
  });
});
