import type { Message } from "@app/shared";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ApiError, type MessagePage } from "@/shared/api";

import {
  mergeHistoryMessages,
  type MessageHistoryData,
} from "./message-history-cache";
import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
} from "./message-history-query-key";
import { updateMessageHistory } from "./message-history-router";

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
    savedFrom: null,
    parentId: null,
    replyCount: 0,
    lastReplyAt: null,
    replyParticipantIds: [],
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

  it.each([401, 404])(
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
});
