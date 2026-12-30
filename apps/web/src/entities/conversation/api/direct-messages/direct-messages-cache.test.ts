import type { Message } from "@app/shared";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  getConversationsControllerFindDirectMessagesQueryKey,
  type DirectMessage,
} from "@/shared/api";

import {
  reconcileDirectMessagesAccess,
  refreshDirectMessagesLists,
  updateDirectMessagesCache,
} from "./direct-messages-cache";
import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
} from "../history/message-history-query-key";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";

const first: DirectMessage = {
  id: "6f1c1c3e-0000-4000-8000-000000000002",
  workspaceId,
  otherUser: {
    id: "6f1c1c3e-0000-4000-8000-000000000003",
    name: "Максим",
    isMember: true,
  },
  lastChangeSeq: "9007199254740992",
  lastReadSeq: "0",
  unreadCount: 0,
  mentionCount: 0,
  firstUnreadSeq: null,
  lastMessageAt: "2026-12-20T08:00:00.000Z",
  createdAt: "2026-12-20T07:00:00.000Z",
};

const second: DirectMessage = {
  ...first,
  id: "6f1c1c3e-0000-4000-8000-000000000004",
  otherUser: {
    id: "6f1c1c3e-0000-4000-8000-000000000005",
    name: "Дмитрий",
    isMember: true,
  },
  lastChangeSeq: "0",
  lastMessageAt: null,
  createdAt: "2026-12-20T09:00:00.000Z",
};

const message: Message = {
  id: "10",
  conversationId: first.id,
  seq: "9007199254740993",
  changeSeq: "9007199254740993",
  clientId: crypto.randomUUID(),
  kind: "user",
  userId: first.otherUser.id,
  text: "Новое сообщение",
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
  createdAt: "2026-12-20T09:00:00.000Z",
};

const initialList = [second, first];

const updatedList: DirectMessage[] = [
  {
    ...first,
    lastChangeSeq: message.changeSeq,
    lastMessageAt: message.createdAt,
  },
  second,
];

const queryKey =
  getConversationsControllerFindDirectMessagesQueryKey(workspaceId);

describe("Обновление списка личных переписок", () => {
  let queryClient: QueryClient;
  let unsubscribers: (() => void)[];

  function observeList(
    request = vi
      .fn<() => Promise<DirectMessage[]>>()
      .mockResolvedValue(initialList),
  ) {
    const observer = new QueryObserver(queryClient, {
      queryKey,
      queryFn: request,
      initialData: initialList,
      staleTime: Infinity,
      meta: {
        directMessagesWorkspaceId: workspaceId,
      },
    });

    unsubscribers.push(observer.subscribe(() => undefined));

    return { observer, request };
  }

  function getList() {
    return queryClient.getQueryData<DirectMessage[]>(queryKey);
  }

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    unsubscribers = [];
  });

  afterEach(() => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }

    queryClient.clear();
  });

  it("обновляет порядок переписок без дополнительного HTTP-запроса", () => {
    const { request } = observeList();

    updateDirectMessagesCache(queryClient, message, () => true);

    expect(getList()).toEqual(updatedList);

    const list = getList();

    updateDirectMessagesCache(queryClient, message, () => true);

    updateDirectMessagesCache(
      queryClient,
      {
        ...message,
        changeSeq: first.lastChangeSeq,
      },
      () => true,
    );

    expect(getList()).toBe(list);
    expect(request).not.toHaveBeenCalled();
  });

  it("сохраняет lastMessageAt при правке или удалении сообщения", () => {
    observeList();

    updateDirectMessagesCache(
      queryClient,
      {
        ...message,
        text: "",
        deletedAt: "2026-12-20T10:00:00.000Z",
      },
      () => true,
      { preserveLastMessageAt: true },
    );

    expect(getList()).toEqual([
      second,
      {
        ...first,
        lastChangeSeq: message.changeSeq,
      },
    ]);
  });

  it("перечитывает список при пропуске номера в правке или удалении", async () => {
    const serverList = [
      {
        ...first,
        lastChangeSeq: "9007199254740994",
        lastMessageAt: "2026-12-20T10:00:00.000Z",
      },
      second,
    ];

    const request = vi
      .fn<() => Promise<DirectMessage[]>>()
      .mockResolvedValue(serverList);

    observeList(request);

    updateDirectMessagesCache(
      queryClient,
      {
        ...message,
        changeSeq: "9007199254740994",
        text: "",
        deletedAt: "2026-12-20T11:00:00.000Z",
      },
      () => true,
      { preserveLastMessageAt: true },
    );

    expect(getList()).toEqual(initialList);

    await waitFor(() => {
      expect(getList()).toEqual(serverList);
    });

    expect(request).toHaveBeenCalledOnce();
  });

  it("не перезаписывает lastMessageAt повтором старого отредактированного сообщения", () => {
    const { request } = observeList();

    updateDirectMessagesCache(
      queryClient,
      {
        ...message,
        seq: "10",
        createdAt: "2026-12-20T07:00:00.000Z",
        editedAt: "2026-12-20T09:30:00.000Z",
      },
      () => true,
    );

    expect(getList()).toEqual([
      second,
      {
        ...first,
        lastChangeSeq: message.changeSeq,
      },
    ]);
    expect(request).not.toHaveBeenCalled();
  });

  it("загружает список при получении сообщения неизвестной переписки", async () => {
    const newConversation: DirectMessage = {
      ...first,
      id: "6f1c1c3e-0000-4000-8000-000000000006",
    };

    const nextList = [newConversation, ...initialList];

    const request = vi
      .fn<() => Promise<DirectMessage[]>>()
      .mockResolvedValue(nextList);

    observeList(request);

    updateDirectMessagesCache(
      queryClient,
      {
        ...message,
        conversationId: newConversation.id,
      },
      () => true,
    );

    await waitFor(() => {
      expect(getList()).toEqual(nextList);
    });

    expect(request).toHaveBeenCalledOnce();
  });

  it("при переподключении повторно загружает только активные списки", async () => {
    const request = vi
      .fn<() => Promise<DirectMessage[]>>()
      .mockResolvedValue(updatedList);

    observeList(request);

    const otherWorkspaceId = "6f1c1c3e-0000-4000-8000-000000000007";

    const otherQueryKey =
      getConversationsControllerFindDirectMessagesQueryKey(otherWorkspaceId);

    const otherRequest = vi
      .fn<() => Promise<DirectMessage[]>>()
      .mockResolvedValue([]);

    await queryClient.query({
      queryKey: otherQueryKey,
      queryFn: otherRequest,
      meta: {
        directMessagesWorkspaceId: otherWorkspaceId,
      },
    });

    otherRequest.mockClear();

    refreshDirectMessagesLists(queryClient, () => true);

    await waitFor(() => {
      expect(getList()).toEqual(updatedList);
    });

    expect(request).toHaveBeenCalledOnce();
    expect(otherRequest).not.toHaveBeenCalled();

    expect(queryClient.getQueryState(otherQueryKey)?.isInvalidated).toBe(true);
  });

  it.each([
    { name: "актуальной сессии", current: true },
    { name: "завершённой сессии", current: false },
  ])("учитывает выполняющийся HTTP-запрос при $name", async ({ current }) => {
    const response = Promise.withResolvers<DirectMessage[]>();

    const request = vi
      .fn<() => Promise<DirectMessage[]>>()
      .mockReturnValueOnce(response.promise)
      .mockResolvedValueOnce(updatedList);

    const { observer } = observeList(request);

    const fetching = observer.refetch();

    let isCurrent = true;

    updateDirectMessagesCache(queryClient, message, () => isCurrent);

    updateDirectMessagesCache(queryClient, message, () => isCurrent);

    expect(request).toHaveBeenCalledOnce();

    isCurrent = current;

    response.resolve(initialList);

    await fetching;

    if (current) {
      await waitFor(() => {
        expect(getList()).toEqual(updatedList);
      });

      expect(request).toHaveBeenCalledTimes(2);
    } else {
      expect(getList()).toEqual(initialList);
      expect(request).toHaveBeenCalledOnce();
    }
  });

  it.each([401, 403, 404])(
    "не изменяет кэш недоступного списка переписок после HTTP %i",
    async (status) => {
      const request = vi
        .fn<() => Promise<DirectMessage[]>>()
        .mockRejectedValue(new ApiError(status, undefined));

      const { observer } = observeList(request);

      await observer.refetch();

      updateDirectMessagesCache(queryClient, message, () => true);

      expect(getList()).toEqual(initialList);
      expect(queryClient.getQueryState(queryKey)?.status).toBe("error");
      expect(request).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { status: 200, keepFirst: true, keepSecond: false },
    { status: 401, keepFirst: false, keepSecond: false },
    { status: 403, keepFirst: false, keepSecond: false },
    { status: 404, keepFirst: false, keepSecond: false },
    { status: 500, keepFirst: true, keepSecond: true },
  ])(
    "защищает кэши переписок при HTTP $status",
    async ({ status, keepFirst, keepSecond }) => {
      const request = vi.fn<() => Promise<DirectMessage[]>>();

      if (status === 200) {
        request.mockResolvedValue([
          {
            ...first,
            otherUser: {
              ...first.otherUser,
              isMember: false,
            },
          },
        ]);
      } else {
        request.mockRejectedValue(new ApiError(status, undefined));
      }

      const { observer } = observeList(request);

      async function cacheHistories(id: string, spaceId: string) {
        const rootKey = getMessageHistoryQueryKey(id);
        const threadKey = getThreadHistoryQueryKey(id, "10");

        const options = {
          queryFn: async () => ({
            messages: [],
            hasMore: false,
            lastChangeSeq: "0",
          }),
          initialPageParam: null,
          getNextPageParam: () => undefined,
        };

        await queryClient.fetchInfiniteQuery({
          ...options,
          queryKey: rootKey,
          meta: {
            historyWorkspaceId: spaceId,
            messageHistoryConversationId: id,
          },
        });

        await queryClient.fetchInfiniteQuery({
          ...options,
          queryKey: threadKey,
          meta: {
            historyWorkspaceId: spaceId,
            threadHistoryConversationId: id,
            threadHistoryParentId: "10",
          },
        });

        return [rootKey, threadKey];
      }

      const firstKeys = await cacheHistories(first.id, workspaceId);
      const secondKeys = await cacheHistories(second.id, workspaceId);
      const otherKeys = await cacheHistories(
        "other-conversation",
        "other-workspace",
      );

      await observer.refetch();

      const query = queryClient.getQueryCache().find({
        queryKey,
        exact: true,
      });

      if (!query) {
        throw new Error("Запрос списка переписок не найден");
      }

      reconcileDirectMessagesAccess(queryClient, query);

      for (const key of firstKeys) {
        expect(queryClient.getQueryData(key) !== undefined).toBe(keepFirst);
      }

      for (const key of secondKeys) {
        expect(queryClient.getQueryData(key) !== undefined).toBe(keepSecond);
      }

      for (const key of otherKeys) {
        expect(queryClient.getQueryData(key)).toBeDefined();
      }
    },
  );
});
