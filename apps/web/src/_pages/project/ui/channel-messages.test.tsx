import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";
import { ProjectChannelPage } from "./project-channel-page";

const socketMock = vi.hoisted(() => {
  const emitWithAck = vi.fn();
  const timeout = vi.fn(() => ({ emitWithAck }));
  const socket = {
    connected: true,
    connect: vi.fn(),
    disconnect: vi.fn(),
    timeout,
    on: vi.fn(),
    off: vi.fn(),
  };
  const io = vi.fn(() => socket);
  return { socket, io, timeout, emitWithAck };
});
vi.mock("socket.io-client", () => ({ io: socketMock.io }));

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000201";
const projectId = "6f1c1c3e-0000-4000-8000-000000000202";
const channelId = "6f1c1c3e-0000-4000-8000-000000000203";
const rootId = "100";
const integrationReplyId = "101";
const userReplyId = "102";

const channel = {
  id: channelId,
  workspaceId,
  projectId,
  name: "Обсуждения",
  isPrivate: false,
  isMember: true,
  lastChangeSeq: "3",
  lastMessageAt: "2026-12-22T10:05:00Z",
  createdAt: "2026-12-22T10:00:00Z",
};

function channelPath() {
  return `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/channels/${channelId}`;
}

function message(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    conversationId: channelId,
    seq: id,
    changeSeq: id,
    clientId: "6f1c1c3e-0000-4000-8000-000000000299",
    kind: "integration",
    userId: null,
    text: "PR по задаче GIT-7 открыт.",
    savedFrom: null,
    parentId: null,
    replyCount: 0,
    lastReplyAt: null,
    replyParticipantIds: [],
    createdAt: "2026-12-22T10:00:00Z",
    ...overrides,
  };
}

const rootMessage = message(rootId, { replyCount: 2 });

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectChannelPage
        workspaceId={workspaceId}
        projectId={projectId}
        channelId={channelId}
      />
    </QueryClientProvider>,
  );
}

describe("Project channel page and PR threads", () => {
  beforeEach(() => {
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json({
          id: "user-1",
          name: "Анна Смирнова",
          email: "anna@orbital.team",
        }),
      ),
    );
    socketMock.emitWithAck.mockReset();
    socketMock.timeout.mockClear();
  });

  it("показывает integration-сообщения, открывает ветку PR и отправляет ответ", async () => {
    let messages = [rootMessage];
    let replies = [
      message(integrationReplyId, {
        kind: "integration",
        text: "Проверки PR по задаче GIT-7 завершены.",
        parentId: rootId,
      }),
      message(userReplyId, {
        kind: "user",
        userId: "user-1",
        text: "Посмотрел, выглядит хорошо",
        parentId: rootId,
      }),
    ];
    let sentPayload: unknown;
    let replyPayload: unknown;

    socketMock.emitWithAck.mockImplementation(
      async (event: string, payload: Record<string, unknown>) => {
        if (event !== "message:send") throw new Error("unexpected event");
        if (payload.parentId === rootId) {
          replyPayload = payload;
          const created = message("106", {
            kind: "user",
            userId: "user-1",
            text: payload.text as string,
            parentId: rootId,
          });
          replies = [...replies, created];
          return { ok: true, message: created };
        }
        sentPayload = payload;
        const created = message("105", {
          kind: "user",
          userId: "user-1",
          text: payload.text as string,
        });
        messages = [...messages, created];
        return { ok: true, message: created };
      },
    );

    server.use(
      http.get(channelPath(), () => HttpResponse.json(channel)),
      http.get(`${API_URL}/api/conversations/${channelId}/messages`, () =>
        HttpResponse.json({
          messages,
          hasMore: false,
          lastChangeSeq: String(messages.length),
        }),
      ),
      http.get(
        `${API_URL}/api/conversations/${channelId}/messages/${rootId}/replies`,
        () =>
          HttpResponse.json({
            messages: replies,
            hasMore: true,
            lastChangeSeq: String(replies.length),
          }),
      ),
    );

    const user = userEvent.setup();
    renderPage();

    expect(
      await screen.findByRole("heading", { name: "# Обсуждения" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("PR по задаче GIT-7 открыт."),
    ).toBeInTheDocument();

    const history = screen
      .getByText("PR по задаче GIT-7 открыт.")
      .closest("article") as HTMLElement;
    expect(within(history).getByText("GitHub")).toBeInTheDocument();
    await user.click(
      within(history).getByRole("button", { name: /Ветка \(2\)/ }),
    );
    expect(
      await screen.findByRole("region", { name: /Ветка/ }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Проверки PR по задаче GIT-7 завершены."),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Посмотрел, выглядит хорошо"),
    ).toBeInTheDocument();
    expect(screen.getByText("Показаны последние ответы")).toBeInTheDocument();

    const rootComposer = screen
      .getByLabelText("Сообщение")
      .closest("form") as HTMLElement;
    await user.click(
      within(rootComposer).getByRole("button", { name: "Отправить" }),
    );
    expect(
      await within(rootComposer).findByText("Введите сообщение"),
    ).toBeInTheDocument();
    expect(socketMock.emitWithAck).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Сообщение"), "Новое сообщение");
    await user.click(
      within(rootComposer).getByRole("button", { name: "Отправить" }),
    );
    await waitFor(() => {
      expect(sentPayload).toEqual({
        conversationId: channelId,
        clientId: expect.any(String),
        text: "Новое сообщение",
      });
    });
    expect(await screen.findByText("Новое сообщение")).toBeInTheDocument();

    const threadRegion = screen.getByRole("region", { name: /Ветка/ });
    await user.type(
      within(threadRegion).getByLabelText("Ответ в ветке"),
      "Ответ из UI",
    );
    await user.click(
      within(threadRegion).getByRole("button", { name: "Отправить" }),
    );
    await waitFor(() => {
      expect(replyPayload).toEqual({
        conversationId: channelId,
        clientId: expect.any(String),
        text: "Ответ из UI",
        parentId: rootId,
      });
    });
    expect(await screen.findByText("Ответ из UI")).toBeInTheDocument();

    await user.click(
      within(threadRegion).getByRole("button", { name: "Закрыть ветку" }),
    );
    expect(screen.queryByRole("region", { name: /Ветка/ })).toBeNull();
  });

  it("делает ссылку на публичный PR в уведомлении кликабельной", async () => {
    const pullRequestUrl = "https://github.com/octo/messenger/pull/7";
    server.use(
      http.get(channelPath(), () => HttpResponse.json(channel)),
      http.get(`${API_URL}/api/conversations/${channelId}/messages`, () =>
        HttpResponse.json({
          messages: [
            message(rootId, {
              text: `PR #7 «Fix» открыт\nАвтор: @octocat\n${pullRequestUrl}\nПроверки: нет данных`,
            }),
          ],
          hasMore: false,
          lastChangeSeq: "1",
        }),
      ),
    );

    renderPage();

    const link = await screen.findByRole("link", { name: pullRequestUrl });
    expect(link).toHaveAttribute("href", pullRequestUrl);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText(/Автор: @octocat/)).toBeInTheDocument();
  });

  it("не показывает ссылку в уведомлении о приватном PR", async () => {
    server.use(
      http.get(channelPath(), () => HttpResponse.json(channel)),
      http.get(`${API_URL}/api/conversations/${channelId}/messages`, () =>
        HttpResponse.json({
          messages: [
            message(rootId, {
              kind: "integration",
              text: "PR по задаче GIT-7 обновлён.",
            }),
          ],
          hasMore: false,
          lastChangeSeq: "1",
        }),
      ),
    );

    renderPage();

    const text = await screen.findByText("PR по задаче GIT-7 обновлён.");
    const article = text.closest("article");
    expect(article).not.toBeNull();
    expect(within(article as HTMLElement).queryByRole("link")).toBeNull();
  });

  it("показывает ошибку отправки и сохраняет текст сообщения", async () => {
    socketMock.emitWithAck.mockResolvedValue({
      ok: false,
      error: "unavailable",
    });
    server.use(
      http.get(channelPath(), () => HttpResponse.json(channel)),
      http.get(`${API_URL}/api/conversations/${channelId}/messages`, () =>
        HttpResponse.json({ messages: [], hasMore: false, lastChangeSeq: "0" }),
      ),
    );

    const user = userEvent.setup();
    renderPage();

    const input = await screen.findByLabelText("Сообщение");
    await user.type(input, "Не отправится");
    await user.click(screen.getByRole("button", { name: "Отправить" }));
    expect(
      await screen.findByText("Сервер временно недоступен, попробуйте ещё раз"),
    ).toBeInTheDocument();
    expect(input).toHaveValue("Не отправится");
    const firstPayload = socketMock.emitWithAck.mock.calls[0]?.[1] as {
      clientId: string;
    };

    socketMock.emitWithAck.mockResolvedValue({
      ok: true,
      message: message("107", {
        kind: "user",
        userId: "user-1",
        text: "Не отправится",
      }),
    });
    await user.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() => expect(input).toHaveValue(""));
    const secondPayload = socketMock.emitWithAck.mock.calls[1]?.[1] as {
      clientId: string;
    };
    expect(secondPayload.clientId).toBe(firstPayload.clientId);
  });

  it("показывает ошибку загрузки канала и повторяет запрос", async () => {
    let channelRequests = 0;
    server.use(
      http.get(channelPath(), () => {
        channelRequests += 1;
        return channelRequests === 1
          ? HttpResponse.json({ message: "error" }, { status: 503 })
          : HttpResponse.json(channel);
      }),
      http.get(`${API_URL}/api/conversations/${channelId}/messages`, () =>
        HttpResponse.json({ messages: [], hasMore: false, lastChangeSeq: "0" }),
      ),
    );

    const user = userEvent.setup();
    renderPage();

    expect(
      await screen.findByText(/Не удалось загрузить канал/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Сообщение")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(
      await screen.findByRole("heading", { name: "# Обсуждения" }),
    ).toBeInTheDocument();
    expect(await screen.findByLabelText("Сообщение")).toBeInTheDocument();
    expect(channelRequests).toBe(2);
  });

  it("показывает метку закрытого канала", async () => {
    server.use(
      http.get(channelPath(), () =>
        HttpResponse.json({ ...channel, isPrivate: true }),
      ),
      http.get(`${API_URL}/api/conversations/${channelId}/messages`, () =>
        HttpResponse.json({ messages: [], hasMore: false, lastChangeSeq: "0" }),
      ),
    );

    renderPage();

    expect(
      await screen.findByRole("heading", { name: "# Обсуждения" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Закрытый канал")).toBeInTheDocument();
  });

  it("для недоступного закрытого канала показывает ошибку и не грузит сообщения", async () => {
    let messageRequests = 0;
    server.use(
      http.get(channelPath(), () =>
        HttpResponse.json({ message: "Channel not found" }, { status: 404 }),
      ),
      http.get(`${API_URL}/api/conversations/${channelId}/messages`, () => {
        messageRequests += 1;
        return HttpResponse.json({
          messages: [],
          hasMore: false,
          lastChangeSeq: "0",
        });
      }),
    );

    renderPage();

    expect(
      await screen.findByText(/Не удалось загрузить канал: Канал недоступен/),
    ).toBeInTheDocument();
    expect(messageRequests).toBe(0);
    expect(screen.queryByLabelText("Сообщение")).toBeNull();
  });

  it("догружает старые сообщения канала и открывает старую ветку PR", async () => {
    const oldRootId = "100";
    const messageRequests: string[] = [];
    server.use(
      http.get(channelPath(), () => HttpResponse.json(channel)),
      http.get(
        `${API_URL}/api/conversations/${channelId}/messages`,
        ({ request }) => {
          const params = new URL(request.url).searchParams;
          messageRequests.push(params.get("beforeSeq") ?? "");
          if (params.get("beforeSeq") === "150") {
            return HttpResponse.json({
              messages: [
                message(oldRootId, {
                  text: "Старое сообщение",
                  replyCount: 1,
                }),
              ],
              hasMore: false,
              lastChangeSeq: "2",
            });
          }
          return HttpResponse.json({
            messages: [
              message("150", {
                kind: "user",
                userId: "user-1",
                text: "Новое сообщение",
              }),
            ],
            hasMore: true,
            lastChangeSeq: "2",
          });
        },
      ),
      http.get(
        `${API_URL}/api/conversations/${channelId}/messages/${oldRootId}/replies`,
        () =>
          HttpResponse.json({
            messages: [
              message("101", {
                kind: "user",
                userId: "user-1",
                parentId: oldRootId,
                text: "Ответ в старой ветке",
              }),
            ],
            hasMore: false,
            lastChangeSeq: "2",
          }),
      ),
    );

    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Новое сообщение")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Загрузить ещё" }));

    const older = await screen.findByText("Старое сообщение");
    const newer = screen.getByText("Новое сообщение");
    expect(
      older.compareDocumentPosition(newer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(messageRequests).toEqual(["", "150"]);
    expect(screen.queryByRole("button", { name: "Загрузить ещё" })).toBeNull();

    const olderArticle = older.closest("article") as HTMLElement;
    await user.click(
      within(olderArticle).getByRole("button", { name: /Ветка \(1\)/ }),
    );
    expect(await screen.findByText("Ответ в старой ветке")).toBeInTheDocument();
  });

  it("после таймаута повторяет тот же текст с тем же clientId, а изменённый — с новым", async () => {
    socketMock.emitWithAck.mockRejectedValue(new Error("timeout"));
    server.use(
      http.get(channelPath(), () => HttpResponse.json(channel)),
      http.get(`${API_URL}/api/conversations/${channelId}/messages`, () =>
        HttpResponse.json({ messages: [], hasMore: false, lastChangeSeq: "0" }),
      ),
    );

    const user = userEvent.setup();
    renderPage();
    const input = await screen.findByLabelText("Сообщение");
    await user.type(input, "Текст для повтора");
    await user.click(screen.getByRole("button", { name: "Отправить" }));
    expect(
      await screen.findByText("Нет связи, попробуйте ещё раз"),
    ).toBeInTheDocument();
    const firstId = (
      socketMock.emitWithAck.mock.calls[0]?.[1] as { clientId: string }
    ).clientId;

    await user.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() =>
      expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2),
    );
    const retryId = (
      socketMock.emitWithAck.mock.calls[1]?.[1] as { clientId: string }
    ).clientId;
    expect(retryId).toBe(firstId);

    await user.clear(input);
    await user.type(input, "Изменённый текст");
    await user.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() =>
      expect(socketMock.emitWithAck).toHaveBeenCalledTimes(3),
    );
    const changedId = (
      socketMock.emitWithAck.mock.calls[2]?.[1] as { clientId: string }
    ).clientId;
    expect(changedId).not.toBe(firstId);
  });
});
