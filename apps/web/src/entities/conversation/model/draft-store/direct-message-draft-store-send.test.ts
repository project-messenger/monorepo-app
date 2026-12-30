import type { SendMessagePayload } from "@app/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { SendMessageResult } from "../../api/send/send-message";
import { useDirectMessageDraftStore } from "./direct-message-draft-store";

const USER_ID = "6f1c1c3e-0000-4000-8000-000000000001";
const OTHER_USER_ID = "6f1c1c3e-0000-4000-8000-000000000002";

const CONVERSATION_ID = "6f1c1c3e-0000-4000-8000-000000000003";
const OTHER_CONVERSATION_ID = "6f1c1c3e-0000-4000-8000-000000000004";

const CLIENT_ID = "6f1c1c3e-0000-4000-8000-000000000005";
const OTHER_CLIENT_ID = "6f1c1c3e-0000-4000-8000-000000000006";

const payload: SendMessagePayload = {
  conversationId: CONVERSATION_ID,
  clientId: CLIENT_ID,
  text: "Первое сообщение",
};

const sentResult: SendMessageResult = {
  status: "sent",
  message: {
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
  },
  historyUpdate: Promise.resolve(true),
};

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

describe("DirectMessageDraftStore — отправка сообщений", () => {
  beforeEach(() => {
    resetStore();

    store.getState().setUser(USER_ID);
    store.getState().setDraft(USER_ID, CONVERSATION_ID, payload.text);
  });

  afterEach(() => {
    resetStore();
  });

  it("не очищает черновик другой переписки при получении ack", () => {
    store.getState().startSend(USER_ID, payload);

    store
      .getState()
      .setDraft(USER_ID, OTHER_CONVERSATION_ID, "Другой черновик");

    store.getState().finishSend(USER_ID, payload, sentResult);

    expect(store.getState().drafts).toEqual({
      [OTHER_CONVERSATION_ID]: "Другой черновик",
    });

    expect(store.getState().pendingMessages).toEqual({});
    expect(store.getState().sendStates).toEqual({});
  });

  it("игнорирует поздний ack после смены пользователя", () => {
    store.getState().startSend(USER_ID, payload);

    store.getState().setUser(OTHER_USER_ID);

    store.getState().setDraft(OTHER_USER_ID, CONVERSATION_ID, "Чужой черновик");

    store.getState().finishSend(USER_ID, payload, sentResult);

    expect(store.getState().userId).toBe(OTHER_USER_ID);

    expect(store.getState().drafts).toEqual({
      [CONVERSATION_ID]: "Чужой черновик",
    });

    expect(store.getState().pendingMessages).toEqual({});
    expect(store.getState().sendStates).toEqual({});
  });

  it("игнорирует ack предыдущей отправки после повторного входа", () => {
    store.getState().startSend(USER_ID, payload);

    store.getState().setUser(null);
    store.getState().setUser(USER_ID);

    const newPayload: SendMessagePayload = {
      ...payload,
      clientId: OTHER_CLIENT_ID,
      text: "Новое сообщение",
    };

    store.getState().setDraft(USER_ID, CONVERSATION_ID, newPayload.text);

    store.getState().startSend(USER_ID, newPayload);

    store.getState().finishSend(USER_ID, payload, sentResult);

    expect(store.getState().drafts[CONVERSATION_ID]).toBe(newPayload.text);

    expect(store.getState().pendingMessages[CONVERSATION_ID]?.payload).toEqual(
      newPayload,
    );

    expect(store.getState().sendStates[CONVERSATION_ID]).toEqual({
      status: "sending",
    });
  });

  it("восстанавливает неподтверждённое сообщение после обновления страницы", async () => {
    store.getState().startSend(USER_ID, payload);

    const savedState = sessionStorage.getItem("direct-message-drafts");

    if (savedState === null) {
      throw new Error("Состояние черновиков не сохранено");
    }

    resetStore();

    sessionStorage.setItem("direct-message-drafts", savedState);

    await store.persist.rehydrate();

    store.getState().setUser(USER_ID);

    expect(store.getState().isInitialized).toBe(true);
    expect(store.getState().drafts[CONVERSATION_ID]).toBe(payload.text);

    expect(store.getState().pendingMessages[CONVERSATION_ID]).toEqual({
      payload,
      clearDraftOnSuccess: true,
    });

    expect(store.getState().sendStates).toEqual({});
  });

  it("отказывается от повтора и сохраняет новый черновик", () => {
    store.getState().startSend(USER_ID, payload);

    store.getState().finishSend(USER_ID, payload, {
      status: "retry",
      reason: "ack_failed",
    });

    store.getState().setDraft(USER_ID, CONVERSATION_ID, "Новый черновик");

    store.getState().discardPendingSend(USER_ID, CONVERSATION_ID);

    expect(store.getState().pendingMessages).toEqual({});
    expect(store.getState().sendStates).toEqual({});
    expect(store.getState().drafts[CONVERSATION_ID]).toBe("Новый черновик");
  });

  it("не позволяет отказаться от повтора во время отправки", () => {
    store.getState().startSend(USER_ID, payload);

    store.getState().discardPendingSend(USER_ID, CONVERSATION_ID);

    expect(store.getState().pendingMessages[CONVERSATION_ID]?.payload).toEqual(
      payload,
    );

    expect(store.getState().sendStates[CONVERSATION_ID]).toEqual({
      status: "sending",
    });
  });

  it("независимо управляет отправкой основной переписки и ветки", () => {
    const threadPayload: SendMessagePayload = {
      ...payload,
      clientId: OTHER_CLIENT_ID,
      parentId: "101",
      text: "Ответ в ветке",
    };

    const threadKey = `${CONVERSATION_ID}:101`;

    const { setDraft, startSend, startRetry, finishSend } = store.getState();

    setDraft(USER_ID, CONVERSATION_ID, threadPayload.text, "101");

    expect(startSend(USER_ID, payload)).toBe(true);
    expect(startSend(USER_ID, threadPayload)).toBe(true);

    expect(store.getState().sendStates).toEqual({
      [CONVERSATION_ID]: { status: "sending" },
      [threadKey]: { status: "sending" },
    });

    setDraft(USER_ID, CONVERSATION_ID, "Черновик другой ветки", "102");

    finishSend(USER_ID, threadPayload, {
      status: "retry",
      reason: "ack_failed",
    });

    expect(startRetry(USER_ID, CONVERSATION_ID, "101")).toEqual(threadPayload);

    finishSend(USER_ID, threadPayload, { status: "sent" });

    expect(store.getState().drafts).toEqual({
      [CONVERSATION_ID]: payload.text,
      [`${CONVERSATION_ID}:102`]: "Черновик другой ветки",
    });

    expect(store.getState().pendingMessages).toEqual({
      [CONVERSATION_ID]: {
        payload,
        clearDraftOnSuccess: true,
      },
    });

    expect(store.getState().sendStates).toEqual({
      [CONVERSATION_ID]: { status: "sending" },
    });
  });

  it("подтверждает ответ независимо от открытой панели и сохраняет новый черновик", () => {
    const threadPayload: SendMessagePayload = {
      ...payload,
      clientId: OTHER_CLIENT_ID,
      parentId: "101",
      text: "Ответ в ветке",
    };

    const threadKey = `${CONVERSATION_ID}:101`;

    const reply = {
      ...sentResult.message,
      clientId: threadPayload.clientId,
      parentId: "101",
      text: threadPayload.text,
      id: "102",
      seq: "102",
      changeSeq: "102",
    };

    const { setDraft, startSend, finishSend, confirmPendingMessages } =
      store.getState();

    setDraft(USER_ID, CONVERSATION_ID, threadPayload.text, "101");

    startSend(USER_ID, payload);
    startSend(USER_ID, threadPayload);

    finishSend(USER_ID, threadPayload, {
      status: "retry",
      reason: "ack_failed",
    });

    setDraft(USER_ID, CONVERSATION_ID, "Новый черновик", "101");

    confirmPendingMessages(USER_ID, [
      { ...reply, userId: OTHER_USER_ID },
      { ...reply, clientId: CLIENT_ID },
      { ...reply, parentId: "103" },
      { ...reply, conversationId: OTHER_CONVERSATION_ID },
    ]);

    expect(store.getState().pendingMessages[threadKey]?.payload).toEqual(
      threadPayload,
    );

    confirmPendingMessages(USER_ID, [reply, reply]);

    expect(store.getState().pendingMessages[threadKey]).toBeUndefined();
    expect(store.getState().sendStates[threadKey]).toBeUndefined();

    expect(store.getState().drafts).toEqual({
      [CONVERSATION_ID]: payload.text,
      [threadKey]: "Новый черновик",
    });

    expect(store.getState().pendingMessages[CONVERSATION_ID]?.payload).toEqual(
      payload,
    );

    expect(store.getState().sendStates[CONVERSATION_ID]).toEqual({
      status: "sending",
    });
  });
});
