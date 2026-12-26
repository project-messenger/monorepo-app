import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useDirectMessageDraftStore } from "./direct-message-draft-store";

const USER_ID = "user-1";
const OTHER_USER_ID = "user-2";
const FIRST_CONVERSATION_ID = "conversation-1";
const SECOND_CONVERSATION_ID = "conversation-2";
const STORAGE_KEY = "direct-message-drafts";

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

describe("DirectMessageDraftStore", () => {
  beforeEach(resetStore);
  afterEach(resetStore);

  it("хранит черновики разных переписок независимо", () => {
    const { setUser, setDraft } = useDirectMessageDraftStore.getState();

    setUser(USER_ID);
    setDraft(USER_ID, FIRST_CONVERSATION_ID, "Первый черновик");
    setDraft(USER_ID, SECOND_CONVERSATION_ID, "Второй черновик");

    expect(useDirectMessageDraftStore.getState().drafts).toEqual({
      [FIRST_CONVERSATION_ID]: "Первый черновик",
      [SECOND_CONVERSATION_ID]: "Второй черновик",
    });
  });

  it("обновляет черновик выбранной переписки", () => {
    const { setUser, setDraft } = useDirectMessageDraftStore.getState();

    setUser(USER_ID);
    setDraft(USER_ID, FIRST_CONVERSATION_ID, "Первый текст");
    setDraft(USER_ID, FIRST_CONVERSATION_ID, "Новый текст");

    expect(
      useDirectMessageDraftStore.getState().drafts[FIRST_CONVERSATION_ID],
    ).toBe("Новый текст");
  });

  it("удаляет пустой черновик, не затрагивая другие переписки", () => {
    const { setUser, setDraft } = useDirectMessageDraftStore.getState();

    setUser(USER_ID);
    setDraft(USER_ID, FIRST_CONVERSATION_ID, "Первый черновик");
    setDraft(USER_ID, SECOND_CONVERSATION_ID, "Второй черновик");
    setDraft(USER_ID, FIRST_CONVERSATION_ID, "");

    expect(useDirectMessageDraftStore.getState().drafts).toEqual({
      [SECOND_CONVERSATION_ID]: "Второй черновик",
    });
  });

  it("сохраняет исходные пробелы и переносы строк", () => {
    const { setUser, setDraft } = useDirectMessageDraftStore.getState();

    const text = "  Первая строка\nВторая строка  ";

    setUser(USER_ID);
    setDraft(USER_ID, FIRST_CONVERSATION_ID, text);

    expect(
      useDirectMessageDraftStore.getState().drafts[FIRST_CONVERSATION_ID],
    ).toBe(text);
  });

  it("не изменяет черновики до инициализации хранилища", () => {
    useDirectMessageDraftStore
      .getState()
      .setDraft(USER_ID, FIRST_CONVERSATION_ID, "Черновик");

    expect(useDirectMessageDraftStore.getState().drafts).toEqual({});
  });

  it("не позволяет другому пользователю изменить черновик", () => {
    const { setUser, setDraft } = useDirectMessageDraftStore.getState();

    setUser(USER_ID);
    setDraft(USER_ID, FIRST_CONVERSATION_ID, "Мой черновик");
    setDraft(OTHER_USER_ID, FIRST_CONVERSATION_ID, "Чужой текст");

    expect(
      useDirectMessageDraftStore.getState().drafts[FIRST_CONVERSATION_ID],
    ).toBe("Мой черновик");
  });

  it("сохраняет и восстанавливает черновики из sessionStorage", async () => {
    const { setUser, setDraft } = useDirectMessageDraftStore.getState();

    setUser(USER_ID);

    setDraft(USER_ID, FIRST_CONVERSATION_ID, "Основной черновик");

    setDraft(USER_ID, FIRST_CONVERSATION_ID, "Черновик первой ветки", "101");

    setDraft(USER_ID, FIRST_CONVERSATION_ID, "Черновик второй ветки", "102");

    const expectedDrafts = {
      [FIRST_CONVERSATION_ID]: "Основной черновик",
      [`${FIRST_CONVERSATION_ID}:101`]: "Черновик первой ветки",
      [`${FIRST_CONVERSATION_ID}:102`]: "Черновик второй ветки",
    };

    const savedState = sessionStorage.getItem(STORAGE_KEY);

    expect(JSON.parse(savedState ?? "null")).toEqual({
      state: {
        userId: USER_ID,
        drafts: expectedDrafts,
        pendingMessages: {},
      },
      version: 0,
    });

    resetStore();

    if (savedState === null) {
      throw new Error("Состояние не было сохранено");
    }

    sessionStorage.setItem(STORAGE_KEY, savedState);

    await useDirectMessageDraftStore.persist.rehydrate();

    expect(useDirectMessageDraftStore.getState()).toMatchObject({
      userId: USER_ID,
      drafts: expectedDrafts,
      isInitialized: false,
    });

    useDirectMessageDraftStore.getState().setUser(USER_ID);

    expect(useDirectMessageDraftStore.getState().isInitialized).toBe(true);
  });
});
