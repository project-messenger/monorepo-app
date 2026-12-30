import type { Message } from "@app/shared";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  getConversationsControllerFindDirectMessagesQueryKey,
  sessionQueryKey,
  type DirectMessage,
  type MessagePage,
  type User,
} from "@/shared/api";

import {
  mergeHistoryMessages,
  type MessageHistoryData,
} from "./message-history-cache";
import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
} from "./message-history-query-key";
import { updateMessageHistory } from "./message-history-router";
import { useDirectMessageDraftStore } from "../../model/draft-store/direct-message-draft-store";

const conversationId = "6f1c1c3e-0000-4000-8000-000000000001";
const userId = "6f1c1c3e-0000-4000-8000-000000000002";

function createMessage(seq: string): Message {
  return {
    id: `message-${seq}`,
    conversationId,
    seq,
    changeSeq: seq,
    clientId: crypto.randomUUID(),
    kind: "user",
    userId,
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
    createdAt: "2026-12-19T10:00:00.000Z",
  };
}

function createHistory(): MessageHistoryData {
  return {
    pages: [
      {
        messages: [createMessage("9"), createMessage("10")],
        hasMore: true,
        lastChangeSeq: "10",
      },
      {
        messages: [createMessage("7"), createMessage("8")],
        hasMore: true,
        lastChangeSeq: "10",
      },
    ],
    pageParams: [null, "9"],
  };
}

describe("mergeHistoryMessages", () => {
  it("добавляет новые сообщения в свежую страницу в правильном порядке", () => {
    const history = createHistory();

    const result = mergeHistoryMessages(history, [
      createMessage("12"),
      createMessage("11"),
    ]);

    expect(result.pages[0].messages.map((message) => message.seq)).toEqual([
      "9",
      "10",
      "11",
      "12",
    ]);

    expect(result.pages[1]).toBe(history.pages[1]);
    expect(result.pageParams).toBe(history.pageParams);
    expect(result.pages[0].lastChangeSeq).toBe("10");

    expect(history.pages[0].messages).toHaveLength(2);
  });

  it("не добавляет повторно полученное сообщение", () => {
    const history = createHistory();
    const message = history.pages[1].messages[0];

    const result = mergeHistoryMessages(history, [message]);

    expect(result).toBe(history);
  });

  it("обновляет существующее сообщение только при большем changeSeq", () => {
    const history = createHistory();
    const message = history.pages[1].messages[0];

    const updatedMessage: Message = {
      ...message,
      changeSeq: "11",
      text: "Обновлённое сообщение",
    };

    const result = mergeHistoryMessages(history, [updatedMessage]);

    expect(result.pages[1].messages[0]).toEqual(updatedMessage);
    expect(history.pages[1].messages[0]).toEqual(message);

    expect(mergeHistoryMessages(result, [message])).toBe(result);
  });

  it("не добавляет сообщение из незагруженной части истории", () => {
    const history = createHistory();

    const result = mergeHistoryMessages(history, [createMessage("6")]);

    expect(result).toBe(history);
  });

  it("добавляет первое сообщение в пустую переписку", () => {
    const history: MessageHistoryData = {
      pages: [
        {
          messages: [],
          hasMore: false,
          lastChangeSeq: "0",
        },
      ],
      pageParams: [null],
    };

    const message = createMessage("1");

    const result = mergeHistoryMessages(history, [message]);

    expect(result.pages[0].messages).toEqual([message]);
    expect(result.pages[0].hasMore).toBe(false);
  });

  it("сохраняет порядок сообщений с большими значениями seq", () => {
    const history: MessageHistoryData = {
      pages: [
        {
          messages: [createMessage("9007199254740991")],
          hasMore: true,
          lastChangeSeq: "9007199254740991",
        },
      ],
      pageParams: [null],
    };

    const result = mergeHistoryMessages(history, [
      createMessage("9007199254740993"),
      createMessage("9007199254740992"),
    ]);

    expect(result.pages[0].messages.map((message) => message.seq)).toEqual([
      "9007199254740991",
      "9007199254740992",
      "9007199254740993",
    ]);
  });
});

describe("updateMessageHistory", () => {
  const queryKey = getMessageHistoryQueryKey(conversationId);

  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          gcTime: Infinity,
        },
      },
    });
  });

  afterEach(() => {
    queryClient.clear();
  });

  it("не создаёт отсутствующий запрос истории", async () => {
    const applied = await updateMessageHistory(queryClient, conversationId, [
      createMessage("11"),
    ]);

    expect(applied).toBe(false);
    expect(queryClient.getQueryState(queryKey)).toBeUndefined();
  });

  it("обновляет историю только сообщениями соответствующей переписки", () => {
    queryClient.setQueryData<MessageHistoryData>(queryKey, createHistory());

    updateMessageHistory(queryClient, conversationId, [
      createMessage("11"),
      {
        ...createMessage("12"),
        conversationId: "another-conversation",
      },
    ]);

    const history = queryClient.getQueryData<MessageHistoryData>(queryKey);

    expect(history?.pages[0].messages.map((message) => message.seq)).toEqual([
      "9",
      "10",
      "11",
    ]);
  });

  it("буферизует сообщения при первоначальной загрузке истории", async () => {
    const response = Promise.withResolvers<MessagePage>();

    const loading = queryClient.infiniteQuery({
      queryKey,
      queryFn: () => response.promise,
      initialPageParam: null,
      getNextPageParam: () => undefined,
    });

    expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe("fetching");

    const applying = updateMessageHistory(queryClient, conversationId, [
      createMessage("11"),
    ]);

    expect(queryClient.getQueryData(queryKey)).toBeUndefined();

    response.resolve(createHistory().pages[0]);

    await loading;
    expect(await applying).toBe(true);

    const history = queryClient.getQueryData<MessageHistoryData>(queryKey);

    expect(history?.pages[0].messages.map((message) => message.seq)).toEqual([
      "9",
      "10",
      "11",
    ]);
  });

  it("буферизует сообщения без дубликатов при загрузке старой истории", async () => {
    const {
      pages: [latestPage, olderPage],
    } = createHistory();

    queryClient.setQueryData<MessageHistoryData>(queryKey, {
      pages: [latestPage],
      pageParams: [null],
    });

    const response = Promise.withResolvers<MessagePage>();

    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey,
      queryFn: () => response.promise,
      initialPageParam: null as string | null,
      getNextPageParam: (lastPage) =>
        lastPage.hasMore ? lastPage.messages[0]?.seq : undefined,
      staleTime: Infinity,
    });

    const unsubscribe = observer.subscribe(() => {});

    try {
      const loading = observer.fetchNextPage();

      expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe("fetching");

      const message = createMessage("12");

      const firstUpdate = updateMessageHistory(queryClient, conversationId, [
        message,
      ]);

      const secondUpdate = updateMessageHistory(queryClient, conversationId, [
        createMessage("11"),
        message,
      ]);

      const pendingHistory =
        queryClient.getQueryData<MessageHistoryData>(queryKey);

      expect(
        pendingHistory?.pages[0].messages.map((message) => message.seq),
      ).toEqual(["9", "10"]);

      response.resolve(olderPage);

      await loading;

      expect(await firstUpdate).toBe(true);
      expect(await secondUpdate).toBe(true);

      const history = queryClient.getQueryData<MessageHistoryData>(queryKey);

      expect(history?.pages[0].messages.map((message) => message.seq)).toEqual([
        "9",
        "10",
        "11",
        "12",
      ]);

      expect(history?.pages[1]).toEqual(olderPage);
      expect(history?.pageParams).toEqual([null, "9"]);
    } finally {
      unsubscribe();
    }
  });

  it("удаляет буфер сообщений при удалении запроса", async () => {
    const response = Promise.withResolvers<MessagePage>();

    const loading = queryClient
      .infiniteQuery({
        queryKey,
        queryFn: () => response.promise,
        initialPageParam: null,
        getNextPageParam: () => undefined,
      })
      .catch(() => undefined);

    const applying = updateMessageHistory(queryClient, conversationId, [
      createMessage("11"),
    ]);

    queryClient.removeQueries({
      queryKey,
      exact: true,
    });

    expect(await applying).toBe(false);

    const newHistory = createHistory();

    queryClient.setQueryData<MessageHistoryData>(queryKey, newHistory);

    response.resolve(createHistory().pages[0]);

    await loading;

    expect(queryClient.getQueryData(queryKey)).toEqual(newHistory);
  });

  it.each([401, 403, 404])(
    "не обновляет историю после ошибки HTTP %i",
    async (status) => {
      const history = createHistory();

      queryClient.setQueryData<MessageHistoryData>(queryKey, history);

      await expect(
        queryClient.infiniteQuery({
          queryKey,
          queryFn: (): Promise<MessagePage> =>
            Promise.reject(new ApiError(status, undefined)),
          initialPageParam: null,
          getNextPageParam: () => undefined,
        }),
      ).rejects.toMatchObject({ status });

      const applied = await updateMessageHistory(queryClient, conversationId, [
        createMessage("11"),
      ]);

      expect(applied).toBe(false);

      expect(queryClient.getQueryData(queryKey)).toEqual(history);

      expect(queryClient.getQueryState(queryKey)?.status).toBe("error");
    },
  );

  it("принимает пустую порцию синхронизации при наличии истории", async () => {
    const history = createHistory();

    queryClient.setQueryData<MessageHistoryData>(queryKey, history);

    const applied = await updateMessageHistory(queryClient, conversationId, []);

    expect(applied).toBe(true);
    expect(queryClient.getQueryData(queryKey)).toBe(history);
  });

  it("принимает повторное сообщение без изменения кэша", async () => {
    const history = createHistory();

    queryClient.setQueryData<MessageHistoryData>(queryKey, history);

    const message = history.pages[0].messages[0];

    const applied = await updateMessageHistory(queryClient, conversationId, [
      message,
    ]);

    expect(applied).toBe(true);
    expect(queryClient.getQueryData(queryKey)).toBe(history);
  });

  it("отклоняет буферизованные обновления при ошибке первоначальной загрузки", async () => {
    const response = Promise.withResolvers<MessagePage>();

    const loading = queryClient
      .infiniteQuery({
        queryKey,
        queryFn: () => response.promise,
        initialPageParam: null,
        getNextPageParam: () => undefined,
      })
      .catch(() => undefined);

    const applying = updateMessageHistory(queryClient, conversationId, [
      createMessage("11"),
    ]);

    response.reject(new ApiError(500, undefined));

    await loading;

    expect(await applying).toBe(false);
    expect(queryClient.getQueryData(queryKey)).toBeUndefined();
  });

  it("разделяет корневые сообщения и ответы по кэшам историй", async () => {
    const threadKey = getThreadHistoryQueryKey(conversationId, "101");
    const unloadedThreadKey = getThreadHistoryQueryKey(conversationId, "102");

    queryClient.setQueryData<MessageHistoryData>(queryKey, createHistory());

    queryClient.setQueryData<MessageHistoryData>(threadKey, {
      pages: [
        {
          messages: [],
          hasMore: false,
          lastChangeSeq: "10",
        },
      ],
      pageParams: [null],
    });

    const rootMessage = createMessage("11");

    const reply: Message = {
      ...createMessage("12"),
      parentId: "101",
    };

    const unloadedReply: Message = {
      ...createMessage("13"),
      parentId: "102",
    };

    expect(
      await updateMessageHistory(queryClient, conversationId, [
        rootMessage,
        reply,
        unloadedReply,
      ]),
    ).toBe(true);

    const rootHistory = queryClient.getQueryData<MessageHistoryData>(queryKey);

    const threadHistory =
      queryClient.getQueryData<MessageHistoryData>(threadKey);

    expect(
      rootHistory?.pages[0].messages.map((message) => message.seq),
    ).toEqual(["9", "10", "11"]);

    expect(threadHistory?.pages[0].messages).toEqual([reply]);

    expect(queryClient.getQueryState(unloadedThreadKey)).toBeUndefined();
  });

  it("подтверждает ответ и обновляет список без загруженных историй", async () => {
    const store = useDirectMessageDraftStore;

    const workspaceId = "6f1c1c3e-0000-4000-8000-000000000003";
    const parentId = "101";

    const threadKey = getThreadHistoryQueryKey(conversationId, parentId);

    const listKey =
      getConversationsControllerFindDirectMessagesQueryKey(workspaceId);

    const conversation: DirectMessage = {
      id: conversationId,
      workspaceId,
      otherUser: {
        id: "6f1c1c3e-0000-4000-8000-000000000004",
        name: "Максим",
        isMember: true,
      },
      lastChangeSeq: "10",
      lastReadSeq: "0",
      unreadCount: 0,
      mentionCount: 0,
      firstUnreadSeq: null,
      lastMessageAt: null,
      createdAt: "2026-12-19T09:00:00.000Z",
    };

    await queryClient.query({
      queryKey: listKey,
      queryFn: () => Promise.resolve([conversation]),
      meta: {
        directMessagesWorkspaceId: workspaceId,
      },
    });

    queryClient.setQueryData<User>(sessionQueryKey, {
      id: userId,
      name: "Анна",
      email: "anna@example.com",
    });

    const rootMessage = createMessage("11");

    const reply: Message = {
      ...createMessage("12"),
      parentId,
      createdAt: "2026-12-19T10:01:00.000Z",
    };

    const payload = {
      conversationId,
      clientId: reply.clientId,
      parentId,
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

      expect(
        await updateMessageHistory(queryClient, conversationId, [
          reply,
          rootMessage,
          reply,
        ]),
      ).toBe(false);

      expect(store.getState().pendingMessages).toEqual({});
      expect(store.getState().sendStates).toEqual({});

      expect(store.getState().drafts).toEqual({
        [conversationId]: "Основной черновик",
      });

      expect(queryClient.getQueryState(queryKey)).toBeUndefined();
      expect(queryClient.getQueryState(threadKey)).toBeUndefined();

      expect(queryClient.getQueryData(listKey)).toEqual([
        {
          ...conversation,
          lastChangeSeq: reply.changeSeq,
          lastMessageAt: reply.createdAt,
        },
      ]);
    } finally {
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

  it.each([true, false])(
    "обновляет сводку без дублей (история ветки загружена: %s)",
    async (hasThreadHistory) => {
      const history = createHistory();
      const root = history.pages[0].messages[0];

      const threadKey = getThreadHistoryQueryKey(conversationId, root.id);

      queryClient.setQueryData(queryKey, history);

      if (hasThreadHistory) {
        queryClient.setQueryData<MessageHistoryData>(threadKey, {
          pages: [
            {
              messages: [],
              hasMore: false,
              lastChangeSeq: "10",
            },
          ],
          pageParams: [null],
        });
      }

      const reply: Message = {
        ...createMessage("11"),
        parentId: root.id,
      };

      await updateMessageHistory(queryClient, conversationId, [reply]);

      await updateMessageHistory(queryClient, conversationId, [reply]);

      const updatedHistory =
        queryClient.getQueryData<MessageHistoryData>(queryKey);

      const updatedRoot = updatedHistory?.pages[0].messages.find(
        (message) => message.id === root.id,
      );

      expect(updatedRoot?.replyCount).toBe(1);

      expect(updatedRoot?.lastReplyAt).toBe(reply.createdAt);

      expect(updatedRoot?.replyParticipantIds).toEqual([userId]);

      expect(updatedHistory?.pages[0].lastChangeSeq).toBe("10");

      expect(updatedHistory?.pages[0].messages).toHaveLength(2);

      const threadHistory =
        queryClient.getQueryData<MessageHistoryData>(threadKey);

      if (hasThreadHistory) {
        expect(threadHistory?.pages[0].messages).toEqual([reply]);
      } else {
        expect(threadHistory).toBeUndefined();
      }
    },
  );

  it("перечитывает неоднозначную сводку и не запускает повторный запрос для дубля", async () => {
    const root: Message = {
      ...createMessage("5"),
      replyCount: 1,
      lastReplyAt: "2026-12-19T12:00:00.000Z",
      replyParticipantIds: [userId],
    };

    const reply: Message = {
      ...createMessage("11"),
      parentId: root.id,
      createdAt: "2026-12-19T11:00:00.000Z",
    };

    const page: MessagePage = {
      messages: [root],
      hasMore: false,
      lastChangeSeq: "10",
    };

    queryClient.setQueryData<MessageHistoryData>(queryKey, {
      pages: [page],
      pageParams: [null],
    });

    const response = Promise.withResolvers<MessagePage>();
    const queryFn = vi.fn(() => response.promise);

    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey,
      queryFn,
      initialPageParam: null as string | null,
      getNextPageParam: () => undefined,
      staleTime: Infinity,
    });

    const unsubscribe = observer.subscribe(() => {});

    try {
      await updateMessageHistory(queryClient, conversationId, [reply]);

      expect(queryFn).toHaveBeenCalledOnce();

      const repeatedUpdate = updateMessageHistory(queryClient, conversationId, [
        reply,
      ]);

      response.resolve({
        ...page,
        lastChangeSeq: "11",
        messages: [
          {
            ...root,
            replyCount: 2,
          },
        ],
      });

      expect(await repeatedUpdate).toBe(true);

      const history = queryClient.getQueryData<MessageHistoryData>(queryKey);

      expect(history?.pages[0].messages[0].replyCount).toBe(2);

      expect(history?.pages[0].threadSummaryNeedsRefresh).toBeUndefined();

      expect(queryFn).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
    }
  });

  it("запрашивает уточнение сводки, если ответ пришёл раньше корня", async () => {
    queryClient.setQueryData<MessageHistoryData>(queryKey, createHistory());

    const root = createMessage("11");

    const reply: Message = {
      ...createMessage("12"),
      parentId: root.id,
    };

    await updateMessageHistory(queryClient, conversationId, [reply]);

    // Не перечитываем историю только из-за отсутствующего корня.
    expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(false);

    await updateMessageHistory(queryClient, conversationId, [root]);

    // Корень появился, его сводку необходимо уточнить.
    expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);

    expect(
      queryClient.getQueryState(
        getThreadHistoryQueryKey(conversationId, root.id),
      ),
    ).toBeUndefined();
  });

  it.each([true, false])(
    "согласует сводку с HTTP-снимком (ответ уже включён: %s)",
    async (snapshotIncludesReply) => {
      const root = createMessage("5");

      const reply: Message = {
        ...createMessage("6"),
        parentId: root.id,
      };

      const initialPage: MessagePage = {
        messages: [root],
        hasMore: false,
        lastChangeSeq: "5",
      };

      queryClient.setQueryData<MessageHistoryData>(queryKey, {
        pages: [initialPage],
        pageParams: [null],
      });

      const response = Promise.withResolvers<MessagePage>();

      const observer = new InfiniteQueryObserver(queryClient, {
        queryKey,
        queryFn: () => response.promise,
        initialPageParam: null as string | null,
        getNextPageParam: () => undefined,
        staleTime: Infinity,
      });

      const unsubscribe = observer.subscribe(() => {});

      try {
        const loading = observer.refetch();

        expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe(
          "fetching",
        );

        const applying = updateMessageHistory(queryClient, conversationId, [
          reply,
        ]);

        response.resolve({
          ...initialPage,
          lastChangeSeq: snapshotIncludesReply ? "6" : "5",
          messages: [
            snapshotIncludesReply
              ? {
                  ...root,
                  replyCount: 1,
                  lastReplyAt: reply.createdAt,
                  replyParticipantIds: [userId],
                }
              : root,
          ],
        });

        await loading;

        expect(await applying).toBe(true);

        const history = queryClient.getQueryData<MessageHistoryData>(queryKey);

        const updatedRoot = history?.pages[0].messages[0];

        expect(updatedRoot?.replyCount).toBe(1);

        expect(updatedRoot?.lastReplyAt).toBe(reply.createdAt);

        expect(updatedRoot?.replyParticipantIds).toEqual([userId]);
      } finally {
        unsubscribe();
      }
    },
  );
});
