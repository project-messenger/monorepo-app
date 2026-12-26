import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { sessionQueryKey, type User } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";
import { clearSession } from "@/features/auth";

import { recoverSession } from "./session-recovery";

const meUrl = `${API_URL}/api/auth/me`;

const user: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000001",
  name: "Анна Смирнова",
  email: "anna@example.com",
};

const otherUser: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000002",
  name: "Елена Петрова",
  email: "elena@example.com",
};

const chatsQueryKey = ["chats"];
const previousChats = [{ id: "chat-1" }];

function setup() {
  const queryClient = new QueryClient();

  queryClient.setQueryData(sessionQueryKey, user);
  queryClient.setQueryData(chatsQueryKey, previousChats);

  return {
    queryClient,
    controller: new AbortController(),
  };
}

describe("recoverSession", () => {
  it("сохраняет кэш при действительной сессии", async () => {
    let requests = 0;

    server.use(
      http.get(meUrl, () => {
        requests++;
        return HttpResponse.json(user);
      }),
    );

    const { queryClient, controller } = setup();

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("valid");
    expect(requests).toBe(1);
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(previousChats);
  });

  it("не даёт поздней очистке затереть сессию, подтверждённую recovery", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));

    const { queryClient, controller } = setup();
    let releaseClear!: () => void;
    let clearStarted!: () => void;
    const clearGate = new Promise<void>((resolve) => {
      releaseClear = resolve;
    });
    const started = new Promise<void>((resolve) => {
      clearStarted = resolve;
    });
    const cancelQueries = queryClient.cancelQueries.bind(queryClient);
    let deferFirstCancel = true;
    vi.spyOn(queryClient, "cancelQueries").mockImplementation(
      async (filters) => {
        if (deferFirstCancel) {
          deferFirstCancel = false;
          clearStarted();
          await clearGate;
        }
        return cancelQueries(filters);
      },
    );

    const clearing = clearSession(queryClient);
    await started;
    expect(await recoverSession(queryClient, user.id, controller.signal)).toBe(
      "valid",
    );

    releaseClear();
    expect(await clearing).toBe(false);
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(previousChats);
  });

  it("очищает кэш при завершении сессии", async () => {
    server.use(http.get(meUrl, () => new HttpResponse(null, { status: 401 })));

    const { queryClient, controller } = setup();

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("expired");
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(queryClient.getQueryData(chatsQueryKey)).toBeUndefined();
  });

  it("обновляет сессию и очищает кэш при смене пользователя", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(otherUser)));

    const { queryClient, controller } = setup();

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("changed");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(otherUser);
    expect(queryClient.getQueryData(chatsQueryKey)).toBeUndefined();
  });

  it("сохраняет сессию и кэш при ошибке сервера", async () => {
    server.use(http.get(meUrl, () => new HttpResponse(null, { status: 500 })));

    const { queryClient, controller } = setup();

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("unavailable");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(previousChats);
  });

  it("не изменяет кэш при отменённой проверке", async () => {
    const { queryClient, controller } = setup();

    controller.abort();

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("cancelled");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(previousChats);
  });

  it("игнорирует устаревший ответ после смены пользователя", async () => {
    const requestStarted = Promise.withResolvers<void>();
    const responseReady = Promise.withResolvers<void>();

    server.use(
      http.get(meUrl, async () => {
        requestStarted.resolve();

        await responseReady.promise;

        return new HttpResponse(null, { status: 401 });
      }),
    );

    const { queryClient, controller } = setup();

    const pending = recoverSession(queryClient, user.id, controller.signal);

    await requestStarted.promise;

    const newChats = [{ id: "chat-2" }];

    queryClient.setQueryData(sessionQueryKey, otherUser);
    queryClient.setQueryData(chatsQueryKey, newChats);

    responseReady.resolve();

    expect(await pending).toBe("cancelled");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(otherUser);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(newChats);
  });

  it.each([
    { currentUser: null, expected: "expired" },
    { currentUser: otherUser, expected: "changed" },
  ])(
    "сохраняет публичный кэш при результате $expected",
    async ({ currentUser, expected }) => {
      server.use(
        http.get(meUrl, () =>
          currentUser
            ? HttpResponse.json(currentUser)
            : new HttpResponse(null, { status: 401 }),
        ),
      );

      const { queryClient, controller } = setup();
      const publicQueryKey = ["invite-preview"];
      const preview = { workspaceId: "workspace" };

      await queryClient.query({
        queryKey: publicQueryKey,
        queryFn: () => Promise.resolve(preview),
        meta: { visibility: "public" },
      });

      const result = await recoverSession(
        queryClient,
        user.id,
        controller.signal,
      );

      expect(result).toBe(expected);
      expect(queryClient.getQueryData(chatsQueryKey)).toBeUndefined();
      expect(queryClient.getQueryData(publicQueryKey)).toEqual(preview);
    },
  );
});
