import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { sessionQueryKey, type User } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { clearSession, handleExpiredSession } from "./handle-expired-session";
import { loginRedirectTarget } from "./logout-redirect";
import { storeSessionUser } from "./store-session-user";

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

  it("clearSession сохраняет public query и удаляет приватные данные", async () => {
    const queryClient = new QueryClient();
    const preview = { workspaceId: "workspace", email: "invited@example.com" };
    await queryClient.fetchQuery({
      queryKey: ["invite-preview"],
      queryFn: () => Promise.resolve(preview),
      meta: { visibility: "public" },
    });
    queryClient.setQueryData(["workspaces"], [{ id: "workspace" }]);

    await clearSession(queryClient, { explicitLogout: true });

    expect(queryClient.getQueryData(["invite-preview"])).toEqual(preview);
    expect(queryClient.getQueryData(["workspaces"])).toBeUndefined();
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(loginRedirectTarget(queryClient, "/overview")).toBe(ROUTES.LOGIN);
  });

  it("clearSession очищает только черновики формы создания проекта и не трогает чужие ключи", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(sessionQueryKey, { id: "1", name: "Test" });
    const draftKey = "create-project-draft:ws:user";
    const directMessageDraftsValue = JSON.stringify({
      state: { drafts: { c1: "hi" } },
      version: 0,
    });
    window.sessionStorage.setItem(draftKey, JSON.stringify({ name: "draft" }));
    window.sessionStorage.setItem(
      "direct-message-drafts",
      directMessageDraftsValue,
    );
    window.sessionStorage.setItem("unrelated-key", "keep-me");

    await clearSession(queryClient);

    expect(window.sessionStorage.getItem(draftKey)).toBeNull();
    expect(window.sessionStorage.getItem("direct-message-drafts")).toBe(
      directMessageDraftsValue,
    );
    expect(window.sessionStorage.getItem("unrelated-key")).toBe("keep-me");
  });

  it("storeSessionUser очищает только черновики формы создания проекта при новом входе и не трогает чужие ключи", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(sessionQueryKey, { id: "old", name: "Old" });
    const draftKey = "create-project-draft:ws:old-user";
    const directMessageDraftsValue = JSON.stringify({
      state: { drafts: { c1: "hi" } },
      version: 0,
    });
    window.sessionStorage.setItem(draftKey, JSON.stringify({ name: "draft" }));
    window.sessionStorage.setItem(
      "direct-message-drafts",
      directMessageDraftsValue,
    );
    window.sessionStorage.setItem("unrelated-key", "keep-me");

    await storeSessionUser(queryClient, {
      id: "new",
      name: "New",
      email: "new@example.com",
    });

    expect(window.sessionStorage.getItem(draftKey)).toBeNull();
    expect(window.sessionStorage.getItem("direct-message-drafts")).toBe(
      directMessageDraftsValue,
    );
    expect(window.sessionStorage.getItem("unrelated-key")).toBe("keep-me");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual({
      id: "new",
      name: "New",
      email: "new@example.com",
    });
  });

  it("следующий вход удаляет устаревший признак явного выхода", async () => {
    const queryClient = new QueryClient();
    await clearSession(queryClient, { explicitLogout: true });
    expect(loginRedirectTarget(queryClient, "/overview")).toBe(ROUTES.LOGIN);

    await storeSessionUser(queryClient, {
      id: "6f1c1c3e-0000-4000-8000-000000000000",
      email: "you@company.ru",
      name: "Иван",
    });

    expect(loginRedirectTarget(queryClient, "/overview")).toBe(
      "/login?returnTo=%2Foverview",
    );
  });
});
