import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, describe, expect, it } from "vitest";

import type { DirectMessage, MessagePage } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { DirectMessageContent } from "./direct-message-content";
import type { TypingChangedPayload } from "@app/shared";
import {
  useDirectMessageDraftStore,
  useTypingStore,
} from "@/entities/conversation";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";
const conversationId = "6f1c1c3e-0000-4000-8000-000000000002";
const secondConversationId = "6f1c1c3e-0000-4000-8000-000000000003";

const currentUser = {
  id: "6f1c1c3e-0000-4000-8000-000000000004",
  name: "Анна Смирнова",
  email: "anna@example.com",
};

const conversation: DirectMessage = {
  id: conversationId,
  workspaceId,
  otherUser: {
    id: "6f1c1c3e-0000-4000-8000-000000000005",
    name: "Елена Петрова",
    isMember: true,
  },
  lastChangeSeq: "0",
  lastReadSeq: "0",
  unreadCount: 0,
  mentionCount: 0,
  firstUnreadSeq: null,
  lastMessageAt: null,
  createdAt: "2026-12-18T08:00:00.000Z",
};

const secondConversation: DirectMessage = {
  ...conversation,
  id: secondConversationId,
  otherUser: {
    id: "6f1c1c3e-0000-4000-8000-000000000006",
    name: "Иван Орлов",
    isMember: true,
  },
};

const emptyPage: MessagePage = {
  messages: [],
  hasMore: false,
  lastChangeSeq: "0",
};

function createPage(id: string, text: string): MessagePage {
  return {
    messages: [
      {
        id: `message-${id}`,
        conversationId: id,
        seq: "1",
        changeSeq: "1",
        clientId: crypto.randomUUID(),
        kind: "user",
        userId: currentUser.id,
        text,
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
      },
    ],
    hasMore: false,
    lastChangeSeq: "1",
  };
}

function mockApi(conversations: DirectMessage[] = [conversation]) {
  server.use(
    http.get(`${API_URL}/api/auth/me`, () => HttpResponse.json(currentUser)),
    http.get(`${API_URL}/api/workspaces`, () =>
      HttpResponse.json([
        {
          id: workspaceId,
          name: "Orbital",
          role: "owner",
        },
      ]),
    ),
    http.get(`${API_URL}/api/workspaces/${workspaceId}/direct-messages`, () =>
      HttpResponse.json(conversations),
    ),
    http.get(`${API_URL}/api/conversations/:id/messages`, () =>
      HttpResponse.json(emptyPage),
    ),
  );
}

function renderContent(id = conversationId) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <DirectMessageContent workspaceId={workspaceId} conversationId={id} />,
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          <VirtuosoMockContext.Provider
            value={{ viewportHeight: 1000, itemHeight: 100 }}
          >
            {children}
          </VirtuosoMockContext.Provider>
        </QueryClientProvider>
      ),
    },
  );
}

function changeTyping(overrides: Partial<TypingChangedPayload> = {}) {
  act(() => {
    useTypingStore.getState().applyTypingEvent({
      conversationId,
      parentId: null,
      userId: conversation.otherUser.id,
      isTyping: true,
      ...overrides,
    });
  });
}

describe("DirectMessageContent", () => {
  afterEach(() => {
    cleanup();
    useTypingStore.getState().clearAll();
    useDirectMessageDraftStore.setState({
      userId: null,
      drafts: {},
      pendingMessages: {},
      sendStates: {},
      isInitialized: false,
    });

    useDirectMessageDraftStore.persist.clearStorage();
  });
  it("отображает загрузку, а затем пустую переписку", async () => {
    mockApi();

    renderContent();

    expect(screen.getByText("Загружаем переписку…")).toBeInTheDocument();

    expect(
      await screen.findByText("В этой переписке пока нет сообщений."),
    ).toBeVisible();

    expect(
      screen.getByRole("heading", { name: "Елена Петрова" }),
    ).toBeVisible();
  });

  it("обрабатывает отсутствие выбранной переписки", async () => {
    mockApi([]);

    renderContent();

    expect(
      await screen.findByText("Переписка не найдена или недоступна"),
    ).toBeVisible();

    expect(
      screen.queryByRole("textbox", { name: "Сообщение…" }),
    ).not.toBeInTheDocument();
  });

  it("позволяет повторить запрос истории после ошибки", async () => {
    mockApi();

    let attempts = 0;

    server.use(
      http.get(
        `${API_URL}/api/conversations/${conversationId}/messages`,
        () => {
          attempts++;

          return attempts === 1
            ? new HttpResponse(null, { status: 500 })
            : HttpResponse.json(emptyPage);
        },
      ),
    );

    const user = userEvent.setup();

    renderContent();

    await user.click(await screen.findByRole("button", { name: "Повторить" }));

    expect(
      await screen.findByText("В этой переписке пока нет сообщений."),
    ).toBeVisible();

    expect(attempts).toBe(2);
  });

  it("скрывает поле ввода при отсутствии доступа к истории", async () => {
    mockApi();

    server.use(
      http.get(
        `${API_URL}/api/conversations/${conversationId}/messages`,
        () => new HttpResponse(null, { status: 404 }),
      ),
    );

    renderContent();

    expect(
      await screen.findByText("Переписка не найдена или недоступна"),
    ).toBeVisible();

    expect(
      screen.queryByRole("textbox", { name: "Сообщение…" }),
    ).not.toBeInTheDocument();
  });

  it("не смешивает сообщения при переключении между переписками", async () => {
    mockApi([conversation, secondConversation]);

    server.use(
      http.get(`${API_URL}/api/conversations/${conversationId}/messages`, () =>
        HttpResponse.json(
          createPage(conversationId, "История первой переписки"),
        ),
      ),
      http.get(
        `${API_URL}/api/conversations/${secondConversationId}/messages`,
        () =>
          HttpResponse.json(
            createPage(secondConversationId, "История второй переписки"),
          ),
      ),
    );

    const { rerender } = renderContent();

    expect(
      await screen.findByText("История первой переписки"),
    ).toBeInTheDocument();

    rerender(
      <DirectMessageContent
        workspaceId={workspaceId}
        conversationId={secondConversationId}
      />,
    );

    expect(
      await screen.findByText("История второй переписки"),
    ).toBeInTheDocument();

    expect(
      screen.queryByText("История первой переписки"),
    ).not.toBeInTheDocument();

    expect(screen.getByRole("heading", { name: "Иван Орлов" })).toBeVisible();
  });

  it("загружает ответы при открытии ветки, обрабатывает ошибку и переключает ветки", async () => {
    mockApi();

    const firstRoot = {
      ...createPage(conversationId, "Первое исходное сообщение").messages[0],
      id: "101",
      replyCount: 1,
    };

    const secondRoot = {
      ...createPage(conversationId, "Второе исходное сообщение").messages[0],
      id: "102",
      seq: "2",
      changeSeq: "2",
    };

    const reply = {
      ...createPage(conversationId, "Ответ первой ветки").messages[0],
      id: "103",
      seq: "3",
      changeSeq: "3",
      parentId: firstRoot.id,
    };

    const requestedThreads: string[] = [];

    server.use(
      http.get(`${API_URL}/api/conversations/${conversationId}/messages`, () =>
        HttpResponse.json({
          messages: [firstRoot, secondRoot],
          hasMore: false,
          lastChangeSeq: "3",
        }),
      ),

      http.get(
        `${API_URL}/api/conversations/${conversationId}/messages/101/replies`,
        () => {
          requestedThreads.push("101");

          if (requestedThreads.length === 1) {
            return new HttpResponse(null, { status: 500 });
          }

          return HttpResponse.json({
            messages: [reply],
            hasMore: false,
            lastChangeSeq: "3",
          });
        },
      ),

      http.get(
        `${API_URL}/api/conversations/${conversationId}/messages/102/replies`,
        () => {
          requestedThreads.push("102");

          return HttpResponse.json({
            messages: [],
            hasMore: false,
            lastChangeSeq: "3",
          });
        },
      ),
    );

    const user = userEvent.setup();

    renderContent();

    await waitFor(() => {
      expect(screen.getByText("Первое исходное сообщение")).toBeVisible();
    });

    expect(requestedThreads).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Открыть ветку" }));

    const firstThread = screen.getByRole("region", {
      name: "Ветка обсуждения",
    });

    expect(
      await within(firstThread).findByText("Не удалось загрузить ответы"),
    ).toBeVisible();

    expect(
      within(firstThread).getByText("Первое исходное сообщение"),
    ).toBeVisible();

    await user.click(
      within(firstThread).getByRole("button", {
        name: "Повторить",
      }),
    );

    expect(
      await within(firstThread).findByText("Ответ первой ветки"),
    ).toBeVisible();

    expect(within(firstThread).getByText("1 ответ")).toBeVisible();

    expect(
      within(firstThread).queryByRole("button", {
        name: "Действия",
      }),
    ).not.toBeInTheDocument();

    expect(screen.getAllByText("Ответ первой ветки")).toHaveLength(1);

    const actions = screen.getAllByRole("button", {
      name: "Действия",
    });

    expect(actions).toHaveLength(2);

    await user.click(actions[1]);

    await user.click(
      await screen.findByRole("menuitem", {
        name: "Открыть ветку",
      }),
    );

    await waitFor(() => {
      const secondThread = screen.getByRole("region", {
        name: "Ветка обсуждения",
      });

      expect(
        within(secondThread).getByText("Второе исходное сообщение"),
      ).toBeVisible();

      expect(within(secondThread).getByText("0 ответов")).toBeVisible();

      expect(
        within(secondThread).queryByText("Загружаем ответы…"),
      ).not.toBeInTheDocument();

      expect(requestedThreads).toEqual(["101", "101", "102"]);
    });

    expect(screen.queryByText("Ответ первой ветки")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Закрыть ветку обсуждения",
      }),
    );

    expect(
      screen.queryByRole("region", { name: "Ветка обсуждения" }),
    ).not.toBeInTheDocument();

    expect(screen.getByText("Первое исходное сообщение")).toBeVisible();
  });

  it("сохраняет независимые черновики при переключении веток", async () => {
    mockApi();

    useDirectMessageDraftStore.getState().setUser(currentUser.id);

    const firstRoot = {
      ...createPage(conversationId, "Первое исходное сообщение").messages[0],
      id: "101",
    };

    const secondRoot = {
      ...createPage(conversationId, "Второе исходное сообщение").messages[0],
      id: "102",
      seq: "2",
      changeSeq: "2",
    };

    server.use(
      http.get(`${API_URL}/api/conversations/${conversationId}/messages`, () =>
        HttpResponse.json({
          messages: [firstRoot, secondRoot],
          hasMore: false,
          lastChangeSeq: "2",
        }),
      ),

      http.get(
        `${API_URL}/api/conversations/${conversationId}/messages/:parentId/replies`,
        () =>
          HttpResponse.json({
            ...emptyPage,
            lastChangeSeq: "2",
          }),
      ),
    );

    const user = userEvent.setup();

    renderContent();

    await waitFor(() => {
      expect(screen.getByText("Первое исходное сообщение")).toBeVisible();
    });

    const mainInput = screen.getByRole("textbox", {
      name: "Сообщение…",
    });

    await user.type(mainInput, "Основной черновик");

    async function openThread(index: number) {
      await user.click(
        screen.getAllByRole("button", { name: "Действия" })[index],
      );

      await user.click(
        await screen.findByRole("menuitem", {
          name: "Открыть ветку",
        }),
      );
    }

    function getThreadInput() {
      return screen.getByRole("textbox", {
        name: "Ответить в ветке…",
      });
    }

    await openThread(0);

    await user.type(getThreadInput(), "Первая ветка");

    expect(getThreadInput()).toHaveValue("Первая ветка");

    await openThread(1);

    expect(getThreadInput()).toHaveValue("");

    await user.type(getThreadInput(), "Вторая ветка");

    await openThread(0);

    expect(getThreadInput()).toHaveValue("Первая ветка");

    await openThread(1);

    expect(getThreadInput()).toHaveValue("Вторая ветка");

    await user.click(
      screen.getByRole("button", {
        name: "Закрыть ветку обсуждения",
      }),
    );

    expect(mainInput).toHaveValue("Основной черновик");
  });

  it("сохраняет основную переписку при недоступности ветки", async () => {
    mockApi();

    const root = {
      ...createPage(conversationId, "Исходное сообщение").messages[0],
      id: "101",
      replyCount: 1,
    };

    server.use(
      http.get(`${API_URL}/api/conversations/${conversationId}/messages`, () =>
        HttpResponse.json({
          messages: [root],
          hasMore: false,
          lastChangeSeq: "1",
        }),
      ),
      http.get(
        `${API_URL}/api/conversations/${conversationId}/messages/101/replies`,
        () => new HttpResponse(null, { status: 404 }),
      ),
    );

    const user = userEvent.setup();

    renderContent();

    await user.click(
      await screen.findByRole("button", { name: "Открыть ветку" }),
    );

    const thread = screen.getByRole("region", {
      name: "Ветка обсуждения",
    });

    expect(
      await within(thread).findByText("Ветка не найдена или недоступна"),
    ).toBeVisible();

    expect(screen.getByText("Исходное сообщение")).toBeVisible();

    expect(screen.getByRole("textbox", { name: "Сообщение…" })).toBeVisible();

    expect(within(thread).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("сохраняет историю удалённой ветки, запрещая новые ответы", async () => {
    mockApi();

    useDirectMessageDraftStore.getState().setUser(currentUser.id);

    const root = {
      ...createPage(conversationId, "").messages[0],
      id: "101",
      changeSeq: "3",
      deletedAt: "2026-12-18T11:00:00.000Z",
      replyCount: 1,
    };

    const reply = {
      ...createPage(conversationId, "Существующий ответ").messages[0],
      id: "102",
      seq: "2",
      changeSeq: "2",
      parentId: root.id,
    };

    server.use(
      http.get(`${API_URL}/api/conversations/${conversationId}/messages`, () =>
        HttpResponse.json({
          messages: [root],
          hasMore: false,
          lastChangeSeq: "3",
        }),
      ),
      http.get(
        `${API_URL}/api/conversations/${conversationId}/messages/101/replies`,
        () =>
          HttpResponse.json({
            messages: [reply],
            hasMore: false,
            lastChangeSeq: "3",
          }),
      ),
    );

    const user = userEvent.setup();

    renderContent();

    await user.click(
      await screen.findByRole("button", { name: "Открыть ветку" }),
    );

    const thread = screen.getByRole("region", {
      name: "Ветка обсуждения",
    });

    expect(await within(thread).findByText("Существующий ответ")).toBeVisible();
    expect(within(thread).getByText("Сообщение удалено")).toBeVisible();
    expect(
      within(thread).getByText("На удалённое сообщение нельзя ответить."),
    ).toBeVisible();

    expect(
      within(thread).getByRole("textbox", { name: "Ответить в ветке…" }),
    ).toBeDisabled();

    expect(screen.getByRole("textbox", { name: "Сообщение…" })).toBeEnabled();
  });

  it("отображает и скрывает индикатор набора в основной переписке", async () => {
    mockApi();

    renderContent();

    await screen.findByRole("textbox", {
      name: "Сообщение…",
    });

    expect(screen.queryByText("Елена печатает…")).not.toBeInTheDocument();

    changeTyping();

    expect(screen.getByText("Елена печатает…")).toBeVisible();

    changeTyping({ isTyping: false });

    expect(screen.queryByText("Елена печатает…")).not.toBeInTheDocument();
  });

  it("не отображает индикаторы других переписок и закрытых веток", async () => {
    mockApi();

    renderContent();

    await screen.findByRole("textbox", {
      name: "Сообщение…",
    });

    changeTyping({
      conversationId: secondConversationId,
    });

    changeTyping({
      parentId: "101",
    });

    expect(screen.queryByText("Елена печатает…")).not.toBeInTheDocument();
  });

  it("не отображает индикатор в read-only переписке", async () => {
    mockApi([
      {
        ...conversation,
        otherUser: {
          ...conversation.otherUser,
          isMember: false,
        },
      },
    ]);

    renderContent();

    await screen.findByRole("textbox", {
      name: "Сообщение…",
    });

    changeTyping();

    expect(screen.queryByText("Елена печатает…")).not.toBeInTheDocument();
  });

  it("отображает независимые индикаторы основной переписки и ветки", async () => {
    mockApi();

    const root = {
      ...createPage(conversationId, "Исходное сообщение").messages[0],
      id: "101",
      replyCount: 1,
    };

    server.use(
      http.get(`${API_URL}/api/conversations/${conversationId}/messages`, () =>
        HttpResponse.json({
          messages: [root],
          hasMore: false,
          lastChangeSeq: "1",
        }),
      ),
      http.get(
        `${API_URL}/api/conversations/${conversationId}/messages/101/replies`,
        () => HttpResponse.json(emptyPage),
      ),
    );

    const user = userEvent.setup();

    renderContent();

    await user.click(
      await screen.findByRole("button", {
        name: "Открыть ветку",
      }),
    );

    const thread = screen.getByRole("region", {
      name: "Ветка обсуждения",
    });

    await within(thread).findByRole("textbox", {
      name: "Ответить в ветке…",
    });

    changeTyping();

    expect(screen.getByText("Елена печатает…")).toBeVisible();

    expect(
      within(thread).queryByText("Елена печатает…"),
    ).not.toBeInTheDocument();

    changeTyping({
      parentId: root.id,
    });

    expect(within(thread).getByText("Елена печатает…")).toBeVisible();

    expect(screen.getAllByText("Елена печатает…")).toHaveLength(2);

    await user.click(
      screen.getByRole("button", {
        name: "Закрыть ветку обсуждения",
      }),
    );

    expect(screen.getAllByText("Елена печатает…")).toHaveLength(1);

    expect(
      useTypingStore.getState().typingUsersByScope[
        `${conversationId}:${root.id}`
      ],
    ).toBeUndefined();

    await user.click(
      await screen.findByRole("button", {
        name: "Открыть ветку",
      }),
    );

    const reopenedThread = screen.getByRole("region", {
      name: "Ветка обсуждения",
    });

    expect(
      within(reopenedThread).queryByText("Елена печатает…"),
    ).not.toBeInTheDocument();
  });
});
