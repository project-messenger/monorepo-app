import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { sessionQueryKey } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { handleExpiredSession } from "./handle-expired-session";

describe("handleExpiredSession", () => {
  it("стирает приватный кэш, обнуляет сессию и уводит на страницу входа", () => {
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
    handleExpiredSession(queryClient, { replace });

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN);
    expect(queryClient.getQueryData(["workspaces"])).toBeUndefined();
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
  });
});
