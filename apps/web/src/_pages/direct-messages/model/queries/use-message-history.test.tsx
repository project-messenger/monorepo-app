import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import type { Message, MessagePage } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";
import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
} from "@/entities/conversation";

import { useMessageHistory } from "./use-message-history";
import { useThreadHistory } from "./use-thread-history";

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
    savedFrom: null,
    parentId: null,
    replyCount: 0,
    lastReplyAt: null,
    replyParticipantIds: [],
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
    ...renderHook(() => useMessageHistory(conversationId, enabled), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    }),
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
          main: useMessageHistory(conversationId),
          thread: useThreadHistory(conversationId, parentId),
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
    });
  });
});
