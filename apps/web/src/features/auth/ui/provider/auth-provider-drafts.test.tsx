import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDirectMessageDraftStore } from "@/entities/conversation";
import { sessionQueryKey, type User } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { clearSession } from "../../model/session/handle-expired-session";
import { storeSessionUser } from "../../model/session/store-session-user";
import { AuthProvider } from "./auth-provider";
import {
  getSessionOwnerId,
  getSessionVersion,
  hasPendingSessionOperation,
} from "../../model/session/session-version";

const USER: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000001",
  name: "Иван",
  email: "ivan@example.com",
};

const OTHER_USER: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000002",
  name: "Анна",
  email: "anna@example.com",
};

const CONVERSATION_ID = "conversation-1";
const DRAFT_TEXT = "Черновик сообщения";
const STORAGE_KEY = "direct-message-drafts";
const ME_URL = `${API_URL}/api/auth/me`;

function resetStore() {
  useDirectMessageDraftStore.setState({
    userId: null,
    drafts: {},
    pendingMessages: {},
    sendStates: {},
    isInitialized: false,
  });

  useDirectMessageDraftStore.persist.clearStorage();
}

function renderProvider(user?: User | null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  if (user !== undefined) {
    queryClient.setQueryData(sessionQueryKey, user);
  }

  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <div>Приложение</div>
      </AuthProvider>
    </QueryClientProvider>,
  );

  return queryClient;
}

function expectClearedDrafts(userId: string | null) {
  expect(useDirectMessageDraftStore.getState()).toMatchObject({
    userId,
    drafts: {},
    pendingMessages: {},
    sendStates: {},
    isInitialized: true,
  });

  expect(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null")).toEqual({
    state: {
      userId,
      drafts: {},
      pendingMessages: {},
    },
    version: 0,
  });
}

describe("AuthProvider — черновики личных переписок", () => {
  beforeEach(() => {
    resetStore();

    const { setUser, setDraft } = useDirectMessageDraftStore.getState();

    setUser(USER.id);
    setDraft(USER.id, CONVERSATION_ID, DRAFT_TEXT);
  });

  afterEach(() => {
    cleanup();
    resetStore();
  });

  it("не удаляет черновик до завершения проверки сессии", async () => {
    useDirectMessageDraftStore.setState({
      isInitialized: false,
    });

    const { promise, resolve } = Promise.withResolvers<void>();

    server.use(
      http.get(ME_URL, async () => {
        await promise;
        return HttpResponse.json(USER);
      }),
    );

    renderProvider();

    expect(useDirectMessageDraftStore.getState().drafts[CONVERSATION_ID]).toBe(
      DRAFT_TEXT,
    );

    expect(useDirectMessageDraftStore.getState().isInitialized).toBe(false);

    resolve();

    await waitFor(() => {
      expect(useDirectMessageDraftStore.getState().isInitialized).toBe(true);
    });

    expect(useDirectMessageDraftStore.getState().drafts[CONVERSATION_ID]).toBe(
      DRAFT_TEXT,
    );
  });

  it("очищает черновики при выходе из аккаунта", async () => {
    const queryClient = renderProvider(USER);

    await act(async () => {
      await clearSession(queryClient, { explicitLogout: true });
    });

    await waitFor(() => {
      expectClearedDrafts(null);
    });
  });

  it("очищает черновики при истечении сессии", async () => {
    server.use(
      http.get(ME_URL, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );

    renderProvider();

    await waitFor(() => {
      expectClearedDrafts(null);
    });
  });

  it("очищает черновики при смене пользователя", async () => {
    const queryClient = renderProvider(USER);

    await act(async () => {
      await storeSessionUser(queryClient, OTHER_USER);
    });

    await waitFor(() => {
      expectClearedDrafts(OTHER_USER.id);
    });
  });

  it("удаляет черновики предыдущего пользователя при открытии приложения с другой сессией", async () => {
    renderProvider(OTHER_USER);

    await waitFor(() => {
      expectClearedDrafts(OTHER_USER.id);
    });
  });

  it.each([true, false])(
    "не запускает повторную запись во время перехода и согласует владельца после него (применён: %s)",
    async (shouldApply) => {
      const queryClient = renderProvider(USER);

      await waitFor(() => {
        expect(getSessionOwnerId(queryClient)).toBe(USER.id);
      });

      queryClient.setQueryData(
        ["private-projects"],
        ["previous-owner-project"],
      );
      const versionBefore = getSessionVersion(queryClient);
      const { promise, resolve } = Promise.withResolvers<void>();
      const cancelQueries = queryClient.cancelQueries.bind(queryClient);
      let deferPrivateCancellation = true;
      const mock = vi
        .spyOn(queryClient, "cancelQueries")
        .mockImplementation(async (filters, options) => {
          if (deferPrivateCancellation && filters?.predicate) {
            deferPrivateCancellation = false;
            await promise;
          }
          return cancelQueries(filters, options);
        });

      let transition!: Promise<boolean>;
      let applied = false;
      try {
        await act(async () => {
          // /me уже обновил наблюдаемого пользователя, а подтверждённая
          // операция записи новой сессии ещё ждёт отмены приватных запросов.
          queryClient.setQueryData(sessionQueryKey, OTHER_USER);
          transition = storeSessionUser(queryClient, OTHER_USER, {
            isCurrent: () => shouldApply,
          });
        });

        expect(hasPendingSessionOperation(queryClient)).toBe(true);
        expect(getSessionVersion(queryClient)).toBe(versionBefore + 1);
        expect(getSessionOwnerId(queryClient)).toBe(USER.id);
        expect(queryClient.getQueryData(["private-projects"])).toEqual([
          "previous-owner-project",
        ]);
      } finally {
        resolve();
        await act(async () => {
          applied = await transition;
        });
        mock.mockRestore();
      }

      expect(applied).toBe(shouldApply);
      await waitFor(() => {
        expect(hasPendingSessionOperation(queryClient)).toBe(false);
        expect(getSessionVersion(queryClient)).toBe(
          versionBefore + (shouldApply ? 1 : 2),
        );
        expect(getSessionOwnerId(queryClient)).toBe(OTHER_USER.id);
        expect(queryClient.getQueryData(["private-projects"])).toBeUndefined();
        expectClearedDrafts(OTHER_USER.id);
      });
    },
  );
});
