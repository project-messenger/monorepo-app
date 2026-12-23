import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useDirectMessageDraftStore } from "@/entities/conversation";
import { sessionQueryKey, type User } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { clearSession } from "../model/handle-expired-session";
import { storeSessionUser } from "../model/store-session-user";
import { AuthProvider } from "./auth-provider";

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
});
