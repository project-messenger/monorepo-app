import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  sessionQueryKey,
  type Message,
  type MessagePage,
  type User,
} from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";
import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
  useDirectMessageDraftStore,
} from "@/entities/conversation";

import { useMessageHistory } from "./use-message-history";
import { useThreadHistory } from "./use-thread-history";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000003";
const conversationId = "6f1c1c3e-0000-4000-8000-000000000001";
const messagesUrl = `${API_URL}/api/conversations/${conversationId}/messages`;

function createMessage(seq: string): Message {
  return {
    id: `message-${seq}`,
    conversationId,
    seq,
    changeSeq: seq,
    clientId: crypto.randomUUID(),
    kind: "user",
    userId: "6f1c1c3e-0000-4000-8000-000000000002",
    text: `Сообщение ${seq}`,
    mentions: [],
    reactions: [],
    savedFrom: null,
    editedAt: null,
    deletedAt: null,
    parentId: null,
    replyToMessageId: null,
    replyTo: null,
    replyCount: 0,
    lastReplyAt: null,
    replyParticipantIds: [],
    threadSubscribed: false,
    threadUnreadCount: 0,
    createdAt: "2026-12-18T10:00:00.000Z",
  };
}

const latestPage: MessagePage = {
  messages: [createMessage("9007199254740993")],
  hasMore: true,
  lastChangeSeq: "9007199254740993",
};

const olderPage: MessagePage = {
  messages: [createMessage("9007199254740992")],
  hasMore: false,
  lastChangeSeq: "9007199254740993",
};

function renderHistory(enabled = true) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return {
    queryClient,
    ...renderHook(
      () => useMessageHistory(workspaceId, conversationId, enabled),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      },
    ),
  };
}

describe("useMessageHistory", () => {
  it("загружает последнюю страницу и запрашивает старые сообщения по beforeSeq", async () => {
    const cursors: (string | null)[] = [];

    server.use(
      http.get(messagesUrl, ({ request }) => {
        const beforeSeq = new URL(request.url).searchParams.get("beforeSeq");

        cursors.push(beforeSeq);

        return HttpResponse.json(beforeSeq === null ? latestPage : olderPage);
      }),
    );

    const { result } = renderHistory();

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.pages).toEqual([latestPage]);
    expect(result.current.hasNextPage).toBe(true);

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.hasNextPage).toBe(false);
    });

    expect(cursors).toEqual([null, "9007199254740993"]);
    expect(result.current.data?.pages).toEqual([latestPage, olderPage]);
  });

  it("не выполняет запрос при отключённой загрузке", () => {
    const { result, queryClient } = renderHistory(false);

    expect(result.current.fetchStatus).toBe("idle");
    expect(result.current.data).toBeUndefined();

    const query = queryClient.getQueryCache().find({
      queryKey: getMessageHistoryQueryKey(conversationId),
      exact: true,
    });

    expect(query?.isActive()).toBe(false);
  });

  it("сохраняет полученную историю после ошибки и позволяет повторить подгрузку", async () => {
    let olderAttempts = 0;

    server.use(
      http.get(messagesUrl, ({ request }) => {
        const beforeSeq = new URL(request.url).searchParams.get("beforeSeq");

        if (beforeSeq === null) {
          return HttpResponse.json(latestPage);
        }

        olderAttempts++;

        return olderAttempts === 1
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json(olderPage);
      }),
    );

    const { result } = renderHistory();

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.isFetchNextPageError).toBe(true);
    });

    expect(result.current.data?.pages).toEqual([latestPage]);

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.pages).toEqual([latestPage, olderPage]);

    expect(olderAttempts).toBe(2);
  });

  it("помечает историю открытой переписки и отслеживает её активность", async () => {
    server.use(http.get(messagesUrl, () => HttpResponse.json(latestPage)));

    const { queryClient, result, unmount } = renderHistory();

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    const query = queryClient.getQueryCache().find({
      queryKey: getMessageHistoryQueryKey(conversationId),
      exact: true,
    });

    expect(query?.meta?.messageHistoryConversationId).toBe(conversationId);
    expect(query?.isActive()).toBe(true);

    unmount();

    expect(query?.isActive()).toBe(false);
  });
});
describe("useThreadHistory", () => {
  it("независимо загружает историю веток и не изменяет кэш основной переписки", async () => {
    const firstParentId = "101";
    const secondParentId = "102";

    const firstReplyPage: MessagePage = {
      ...latestPage,
      messages: [
        {
          ...createMessage("9007199254740993"),
          parentId: firstParentId,
        },
      ],
    };

    const olderReplyPage: MessagePage = {
      ...olderPage,
      messages: [
        {
          ...createMessage("9007199254740992"),
          parentId: firstParentId,
        },
      ],
    };

    const secondReplyPage: MessagePage = {
      ...olderPage,
      messages: [
        {
          ...createMessage("9007199254740991"),
          parentId: secondParentId,
        },
      ],
    };

    const cursors: (string | null)[] = [];

    server.use(
      http.get(messagesUrl, () => HttpResponse.json(latestPage)),

      http.get(`${messagesUrl}/${firstParentId}/replies`, ({ request }) => {
        const beforeSeq = new URL(request.url).searchParams.get("beforeSeq");

        cursors.push(beforeSeq);

        return HttpResponse.json(
          beforeSeq === null ? firstReplyPage : olderReplyPage,
        );
      }),

      http.get(`${messagesUrl}/${secondParentId}/replies`, () =>
        HttpResponse.json(secondReplyPage),
      ),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { result, rerender } = renderHook(
      ({ parentId }) => ({
        main: useMessageHistory(workspaceId, conversationId),
        thread: useThreadHistory(workspaceId, conversationId, parentId),
      }),
      {
        initialProps: { parentId: firstParentId },
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      },
    );

    await waitFor(() => {
      expect(result.current.main.isSuccess).toBe(true);
      expect(result.current.thread.isSuccess).toBe(true);
    });

    expect(result.current.thread.data?.pages).toEqual([firstReplyPage]);

    await act(async () => {
      await result.current.thread.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.thread.hasNextPage).toBe(false);

      expect(result.current.thread.data?.pages).toEqual([
        firstReplyPage,
        olderReplyPage,
      ]);
    });

    expect(cursors).toEqual([null, "9007199254740993"]);

    const firstThreadHistory = result.current.thread.data;

    rerender({ parentId: secondParentId });

    await waitFor(() => {
      expect(result.current.thread.data?.pages).toEqual([secondReplyPage]);
    });

    expect(result.current.main.data?.pages).toEqual([latestPage]);

    expect(
      queryClient.getQueryData(
        getThreadHistoryQueryKey(conversationId, firstParentId),
      ),
    ).toEqual(firstThreadHistory);

    const threadQuery = queryClient.getQueryCache().find({
      queryKey: getThreadHistoryQueryKey(conversationId, secondParentId),
      exact: true,
    });

    expect(threadQuery?.meta?.messageHistoryConversationId).toBeUndefined();

    expect(threadQuery?.meta?.threadHistoryConversationId).toBe(conversationId);

    expect(threadQuery?.meta?.threadHistoryParentId).toBe(secondParentId);
  });
  it("подтверждает незавершённую отправку при обновлении закрытой ветки", async () => {
    const parentId = "101";
    const userId = "6f1c1c3e-0000-4000-8000-000000000002";

    const reply: Message = {
      ...createMessage("6"),
      userId,
      parentId,
    };

    let replyPage: MessagePage = {
      messages: [],
      hasMore: false,
      lastChangeSeq: "5",
    };

    server.use(
      http.get(`${messagesUrl}/${parentId}/replies`, () =>
        HttpResponse.json(replyPage),
      ),
    );

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    queryClient.setQueryData<User>(sessionQueryKey, {
      id: userId,
      name: "Анна",
      email: "anna@example.com",
    });

    const store = useDirectMessageDraftStore;

    const payload = {
      conversationId,
      parentId,
      clientId: reply.clientId,
      text: reply.text,
    };

    try {
      store.getState().setUser(userId);

      store.getState().setDraft(userId, conversationId, "Основной черновик");

      store.getState().setDraft(userId, conversationId, reply.text, parentId);

      store.getState().startSend(userId, payload);

      store.getState().finishSend(userId, payload, {
        status: "retry",
        reason: "ack_failed",
      });

      const { result, unmount } = renderHook(
        () => useThreadHistory(workspaceId, conversationId, parentId),
        {
          wrapper: ({ children }) => (
            <QueryClientProvider client={queryClient}>
              {children}
            </QueryClientProvider>
          ),
        },
      );

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      unmount();

      replyPage = {
        messages: [reply],
        hasMore: false,
        lastChangeSeq: "6",
      };

      await queryClient.refetchQueries({
        queryKey: getThreadHistoryQueryKey(conversationId, parentId),
        exact: true,
        type: "inactive",
      });

      expect(store.getState().pendingMessages).toEqual({});

      expect(store.getState().sendStates).toEqual({});

      expect(store.getState().drafts).toEqual({
        [conversationId]: "Основной черновик",
      });
    } finally {
      queryClient.clear();

      store.setState({
        userId: null,
        drafts: {},
        pendingMessages: {},
        sendStates: {},
        isInitialized: false,
      });

      store.persist.clearStorage();
    }
  });
});
