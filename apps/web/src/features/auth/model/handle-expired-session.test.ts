import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { useDirectMessageDraftStore } from "@/entities/conversation";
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

  it("не очищает новый owner cache, если пользователь сменился во время ожидания", async () => {
    const queryClient = new QueryClient();
    const previousUser = {
      id: "previous-user",
      email: "previous@example.com",
      name: "Previous",
    };
    const currentUser = {
      id: "current-user",
      email: "current@example.com",
      name: "Current",
    };
    const privateProjects = ["current-project"];
    queryClient.setQueryData(sessionQueryKey, previousUser);
    queryClient.setQueryData(["private-projects"], privateProjects);

    let releaseCancellation!: () => void;
    let cancellationStarted!: () => void;
    const cancellationGate = new Promise<void>((resolve) => {
      releaseCancellation = resolve;
    });
    const started = new Promise<void>((resolve) => {
      cancellationStarted = resolve;
    });
    const cancelQueries = queryClient.cancelQueries.bind(queryClient);
    let deferSessionCancellation = true;
    vi.spyOn(queryClient, "cancelQueries").mockImplementation(
      async (filters) => {
        if (
          deferSessionCancellation &&
          filters?.queryKey?.[0] === sessionQueryKey[0]
        ) {
          deferSessionCancellation = false;
          cancellationStarted();
          await cancellationGate;
        }
        return cancelQueries(filters);
      },
    );

    const clearing = clearSession(queryClient);
    await started;
    queryClient.setQueryData(sessionQueryKey, currentUser);
    releaseCancellation();

    expect(await clearing).toBe(false);
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(currentUser);
    expect(queryClient.getQueryData(["private-projects"])).toEqual(
      privateProjects,
    );
  });

  it("clearSession очищает личные черновики и черновики формы проекта, сохраняя чужие ключи", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(sessionQueryKey, { id: "1", name: "Test" });
    const draftKey = "create-project-draft:ws:user";
    useDirectMessageDraftStore.getState().setUser("direct-message-owner");
    useDirectMessageDraftStore
      .getState()
      .setDraft("direct-message-owner", "conversation-1", "черновик");
    window.sessionStorage.setItem(draftKey, JSON.stringify({ name: "draft" }));
    window.sessionStorage.setItem("unrelated-key", "keep-me");

    await clearSession(queryClient);

    expect(window.sessionStorage.getItem(draftKey)).toBeNull();
    expect(useDirectMessageDraftStore.getState()).toMatchObject({
      userId: null,
      drafts: {},
      pendingMessages: {},
      sendStates: {},
    });
    expect(window.sessionStorage.getItem("unrelated-key")).toBe("keep-me");
  });

  it("storeSessionUser очищает приватные черновики при новом входе и не трогает чужие ключи", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(sessionQueryKey, { id: "old", name: "Old" });
    const draftKey = "create-project-draft:ws:old-user";
    window.sessionStorage.setItem(draftKey, JSON.stringify({ name: "draft" }));
    window.sessionStorage.setItem("unrelated-key", "keep-me");

    await storeSessionUser(queryClient, {
      id: "new",
      name: "New",
      email: "new@example.com",
    });

    expect(window.sessionStorage.getItem(draftKey)).toBeNull();
    expect(useDirectMessageDraftStore.getState()).toMatchObject({
      userId: "new",
      drafts: {},
      pendingMessages: {},
      sendStates: {},
    });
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
