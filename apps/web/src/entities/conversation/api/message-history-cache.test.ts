import type { Message } from "@app/shared";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ApiError, type MessagePage } from "@/shared/api";

import {
  mergeHistoryMessages,
  updateMessageHistory,
  type MessageHistoryData,
} from "./message-history-cache";
import { getMessageHistoryQueryKey } from "./message-history-query-key";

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

  it("does not create a missing history query", () => {
    updateMessageHistory(queryClient, conversationId, [createMessage("11")]);

    expect(queryClient.getQueryState(queryKey)).toBeUndefined();
  });

  it("updates cached history only with messages from the conversation", () => {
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

  it("buffers messages during the initial history request", async () => {
    const response = Promise.withResolvers<MessagePage>();

    const loading = queryClient.fetchInfiniteQuery({
      queryKey,
      queryFn: () => response.promise,
      initialPageParam: null,
      getNextPageParam: () => undefined,
    });

    expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe("fetching");

    updateMessageHistory(queryClient, conversationId, [createMessage("11")]);

    expect(queryClient.getQueryData(queryKey)).toBeUndefined();

    response.resolve(createHistory().pages[0]);

    await loading;

    const history = queryClient.getQueryData<MessageHistoryData>(queryKey);

    expect(history?.pages[0].messages.map((message) => message.seq)).toEqual([
      "9",
      "10",
      "11",
    ]);
  });

  it("buffers and deduplicates messages while loading older history", async () => {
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

      updateMessageHistory(queryClient, conversationId, [message]);

      updateMessageHistory(queryClient, conversationId, [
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

  it("discards buffered messages when the query is removed", async () => {
    const response = Promise.withResolvers<MessagePage>();

    const loading = queryClient
      .fetchInfiniteQuery({
        queryKey,
        queryFn: () => response.promise,
        initialPageParam: null,
        getNextPageParam: () => undefined,
      })
      .catch(() => undefined);

    updateMessageHistory(queryClient, conversationId, [createMessage("11")]);

    queryClient.removeQueries({
      queryKey,
      exact: true,
    });

    const newHistory = createHistory();

    queryClient.setQueryData<MessageHistoryData>(queryKey, newHistory);

    response.resolve(createHistory().pages[0]);

    await loading;

    expect(queryClient.getQueryData(queryKey)).toEqual(newHistory);
  });

  it.each([401, 404])(
    "does not update history after an HTTP %i error",
    async (status) => {
      const history = createHistory();

      queryClient.setQueryData<MessageHistoryData>(queryKey, history);

      await expect(
        queryClient.fetchInfiniteQuery({
          queryKey,
          queryFn: (): Promise<MessagePage> =>
            Promise.reject(new ApiError(status, undefined)),
          initialPageParam: null,
          getNextPageParam: () => undefined,
        }),
      ).rejects.toMatchObject({ status });

      updateMessageHistory(queryClient, conversationId, [createMessage("11")]);

      expect(queryClient.getQueryData(queryKey)).toEqual(history);

      expect(queryClient.getQueryState(queryKey)?.status).toBe("error");
    },
  );
});
