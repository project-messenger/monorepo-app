import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sessionQueryKey } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

import { useAuthSuccess } from "./use-auth-success";

const workspacesUrl = `${API_URL}/api/workspaces`;

const user = {
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: "you@company.ru",
  name: "Иван",
};

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const { result } = renderHook(() => useAuthSuccess(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

  return { queryClient, result };
}

beforeEach(() => {
  push.mockClear();
});

describe("useAuthSuccess", () => {
  it("чистит кэш прошлого пользователя и переходит в первое пространство", async () => {
    server.use(
      http.get(workspacesUrl, () =>
        HttpResponse.json([
          {
            id: "6f1c1c3e-1111-4111-8111-111111111111",
            name: "Ромашки",
            role: "member",
          },
        ]),
      ),
    );
    const { queryClient, result } = setup();
    // Данные прошлого пользователя: сессия и не-сессия.
    queryClient.setQueryData(sessionQueryKey, { ...user, name: "Старый" });
    queryClient.setQueryData(["chats"], [{ id: 1, title: "Старый чат" }]);
    const cancelQueries = vi.spyOn(queryClient, "cancelQueries");

    await act(() => result.current.finish(user));

    expect(cancelQueries).toHaveBeenCalled();
    // Сессия перезаписана новым пользователем, чужие запросы удалены.
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(["chats"])).toBeUndefined();
    expect(push).toHaveBeenCalledWith(
      "/6f1c1c3e-1111-4111-8111-111111111111/members",
    );
  });

  it("без пространств переходит на экран создания пространства", async () => {
    server.use(http.get(workspacesUrl, () => HttpResponse.json([])));
    const { queryClient, result } = setup();

    await act(() => result.current.finish(user));

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(push).toHaveBeenCalledWith(ROUTES.CREATE_WORKSPACE);
  });

  it("с returnTo возвращает на исходную страницу", async () => {
    server.use(http.get(workspacesUrl, () => HttpResponse.json([])));
    const { queryClient, result } = setup();

    await act(() =>
      result.current.finish(user, { returnTo: "/abc/members?tab=x" }),
    );

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/abc/members?tab=x");
  });

  it("с returnTo и непустым списком пространств возвращает на returnTo", async () => {
    server.use(
      http.get(workspacesUrl, () =>
        HttpResponse.json([
          {
            id: "6f1c1c3e-1111-4111-8111-111111111111",
            name: "Orbital",
            role: "owner",
          },
        ]),
      ),
    );
    const { queryClient, result } = setup();

    await act(() => result.current.finish(user, { returnTo: "/abc/members" }));

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/abc/members");
    expect(push).not.toHaveBeenCalledWith(
      "/6f1c1c3e-1111-4111-8111-111111111111/members",
    );
  });

  it.each(["/login", "//evil.com", "https://evil.com"])(
    "небезопасный returnTo %s игнорируется",
    async (returnTo) => {
      server.use(http.get(workspacesUrl, () => HttpResponse.json([])));
      const { queryClient, result } = setup();

      await act(() => result.current.finish(user, { returnTo }));

      expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
      expect(push).toHaveBeenCalledWith(ROUTES.CREATE_WORKSPACE);
    },
  );

  it("при ошибке списка пространств всё равно уходит с экрана входа", async () => {
    server.use(http.get(workspacesUrl, () => HttpResponse.error()));
    const { queryClient, result } = setup();

    await act(() => result.current.finish(user));

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(push).toHaveBeenCalledWith(ROUTES.OVERVIEW);
  });
});
