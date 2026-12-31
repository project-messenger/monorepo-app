import type { SendMessagePayload } from "@app/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useDirectMessageDraftStore } from "@/entities/conversation";
import {
  sessionQueryKey,
  type Message,
  type MessagePage,
  type User,
} from "@/shared/api";
import { useConnectionStore } from "@/shared/realtime";

import { useDirectMessageComposer } from "./use-direct-message-composer";

const USER_ID = "6f1c1c3e-0000-4000-8000-000000000001";
const CONVERSATION_ID = "6f1c1c3e-0000-4000-8000-000000000002";
const CLIENT_ID = "6f1c1c3e-0000-4000-8000-000000000003";
const OTHER_ID = "6f1c1c3e-0000-4000-8000-000000000004";

const user: User = {
  id: USER_ID,
  name: "Максим Волков",
  email: "max@example.com",
};

const payload: SendMessagePayload = {
  conversationId: CONVERSATION_ID,
  clientId: CLIENT_ID,
  text: "Первое сообщение",
};

const message: Message = {
  ...payload,
  id: "1",
  seq: "1",
  changeSeq: "1",
  kind: "user",
  userId: USER_ID,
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
  createdAt: "2026-12-20T10:00:00.000Z",
};

function createHistory(item: Message): MessagePage[] {
  return [
    {
      messages: [item],
      hasMore: false,
      lastChangeSeq: item.changeSeq,
    },
  ];
}

const confirmedPages = createHistory(message);

const store = useDirectMessageDraftStore;

function resetStore() {
  store.setState({
    userId: null,
    drafts: {},
    pendingMessages: {},
    sendStates: {},
    isInitialized: false,
  });

  store.persist.clearStorage();
}

describe("useDirectMessageComposer — подтверждение через историю", () => {
  let queryClient: QueryClient;

  function renderComposer(historyPages?: readonly MessagePage[]) {
    return renderHook(
      ({ pages }: { pages?: readonly MessagePage[] }) =>
        useDirectMessageComposer(USER_ID, CONVERSATION_ID, true, pages),
      {
        initialProps: {
          pages: historyPages,
        },
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      },
    );
  }

  beforeEach(() => {
    resetStore();

    queryClient = new QueryClient();
    queryClient.setQueryData<User>(sessionQueryKey, user);

    store.getState().setUser(USER_ID);
    store.getState().setDraft(USER_ID, CONVERSATION_ID, payload.text);
    store.getState().startSend(USER_ID, payload);

    store.getState().finishSend(USER_ID, payload, {
      status: "retry",
      reason: "ack_failed",
    });

    useConnectionStore.getState().setStatus("connected");
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    resetStore();

    useConnectionStore.getState().setStatus("offline");
  });

  it("подтверждает отправку при появлении сообщения в истории", () => {
    const { result, rerender } = renderComposer();

    expect(result.current.canRetry).toBe(false);

    rerender({
      pages: [
        {
          messages: [],
          hasMore: false,
          lastChangeSeq: "0",
        },
      ],
    });

    expect(result.current.canRetry).toBe(true);

    rerender({ pages: confirmedPages });

    expect(result.current.draft).toBe("");
    expect(result.current.canRetry).toBe(false);
    expect(store.getState().pendingMessages).toEqual({});
    expect(store.getState().sendStates).toEqual({});
  });

  it("сохраняет изменённый черновик после подтверждения сообщения", () => {
    const { result, rerender } = renderComposer();

    act(() => {
      result.current.handleDraftChange("Следующее сообщение");
    });

    rerender({ pages: confirmedPages });

    expect(result.current.draft).toBe("Следующее сообщение");
    expect(result.current.canSend).toBe(true);
    expect(result.current.canRetry).toBe(false);
    expect(store.getState().pendingMessages).toEqual({});
  });

  it("подтверждает восстановленную отправку после обновления страницы", () => {
    store.setState({
      sendStates: {},
    });

    const { result } = renderComposer(confirmedPages);

    expect(result.current.draft).toBe("");
    expect(result.current.canRetry).toBe(false);
    expect(store.getState().pendingMessages).toEqual({});
  });

  it.each([
    {
      name: "clientId",
      item: { ...message, clientId: OTHER_ID },
    },
    {
      name: "userId",
      item: { ...message, userId: OTHER_ID },
    },
    {
      name: "conversationId",
      item: { ...message, conversationId: OTHER_ID },
    },
    {
      name: "parentId",
      item: { ...message, parentId: "101" },
    },
  ])("не подтверждает отправку при несовпадении $name", ({ item }) => {
    const { result } = renderComposer(createHistory(item));

    expect(result.current.draft).toBe(payload.text);
    expect(result.current.canRetry).toBe(true);

    expect(store.getState().pendingMessages[CONVERSATION_ID]?.payload).toEqual(
      payload,
    );
  });

  it("не обрабатывает подтверждение после завершения сессии", () => {
    const { rerender } = renderComposer();

    queryClient.setQueryData(sessionQueryKey, null);

    rerender({ pages: confirmedPages });

    expect(store.getState().drafts[CONVERSATION_ID]).toBe(payload.text);

    expect(store.getState().pendingMessages[CONVERSATION_ID]?.payload).toEqual(
      payload,
    );
  });
});
