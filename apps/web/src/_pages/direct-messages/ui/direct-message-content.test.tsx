import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { VirtuosoMockContext } from "react-virtuoso";
import { describe, expect, it } from "vitest";

import type { DirectMessage, MessagePage } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { DirectMessageContent } from "./direct-message-content";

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

describe("DirectMessageContent", () => {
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
});
