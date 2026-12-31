import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { sessionQueryKey } from "@/shared/api";

import { useAuthSuccess } from "./use-auth-success";

const user = {
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: "you@company.ru",
  name: "Иван",
};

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

describe("useAuthSuccess", () => {
  it("записывает новую сессию и очищает приватный кэш без навигации", async () => {
    const { queryClient, result } = setup();
    queryClient.setQueryData(sessionQueryKey, { ...user, name: "Старый" });
    queryClient.setQueryData(["chats"], [{ id: 1, title: "Старый чат" }]);
    const cancelQueries = vi.spyOn(queryClient, "cancelQueries");

    await act(() => result.current.finish(user));

    expect(cancelQueries).toHaveBeenCalled();
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(["chats"])).toBeUndefined();
  });

  it("не удаляет public query при смене пользователя", async () => {
    const { queryClient, result } = setup();
    const preview = { workspaceId: "workspace", email: "new@example.com" };
    await queryClient.fetchQuery({
      queryKey: ["invite-preview"],
      queryFn: () => Promise.resolve(preview),
      meta: { visibility: "public" },
    });

    await act(() => result.current.finish(user));

    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(["invite-preview"])).toEqual(preview);
  });
});
