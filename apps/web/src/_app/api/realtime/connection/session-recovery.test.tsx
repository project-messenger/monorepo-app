import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getWorkspacesControllerFindMineQueryKey,
  sessionQueryKey,
  type User,
} from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";
import {
  clearSession,
  getSessionVersion,
  storeSessionUser,
} from "@/features/auth";
import { CreateWorkspaceForm } from "@/_pages/create-workspace/ui/create-workspace-form";

const { push, replace, toastError, toastSuccess } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
}));

vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

import { recoverSession } from "./session-recovery";

const meUrl = `${API_URL}/api/auth/me`;
const workspacesUrl = `${API_URL}/api/workspaces`;
const invitationsUrl = `${API_URL}/api/invitations`;
const workspaceResponse = {
  id: "workspace-created-during-recovery",
  name: "Orbital",
  role: "owner",
};

const user: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000001",
  name: "Анна Смирнова",
  email: "anna@example.com",
};

const otherUser: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000002",
  name: "Елена Петрова",
  email: "elena@example.com",
};

const chatsQueryKey = ["chats"];
const previousChats = [{ id: "chat-1" }];

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
  toastError.mockClear();
  toastSuccess.mockClear();
});

function setup() {
  const queryClient = new QueryClient();

  queryClient.setQueryData(sessionQueryKey, user);
  queryClient.setQueryData(chatsQueryKey, previousChats);

  return {
    queryClient,
    controller: new AbortController(),
  };
}

describe("recoverSession", () => {
  it("не делает успешное создание пространства устаревшим при recovery той же сессии", async () => {
    let releaseWorkspaceResponse!: () => void;
    let markWorkspaceRequestStarted!: () => void;
    const workspaceResponseGate = new Promise<void>((resolve) => {
      releaseWorkspaceResponse = resolve;
    });
    const workspaceRequestStarted = new Promise<void>((resolve) => {
      markWorkspaceRequestStarted = resolve;
    });
    server.use(
      http.get(meUrl, () => HttpResponse.json(user)),
      http.get(invitationsUrl, () => HttpResponse.json([])),
      http.post(workspacesUrl, async () => {
        markWorkspaceRequestStarted();
        await workspaceResponseGate;
        return HttpResponse.json(workspaceResponse, { status: 201 });
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    });
    queryClient.setQueryData(sessionQueryKey, user);
    const versionBeforeRecovery = getSessionVersion(queryClient);
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
    render(
      <QueryClientProvider client={queryClient}>
        <CreateWorkspaceForm />
      </QueryClientProvider>,
    );

    const actor = userEvent.setup();
    await actor.type(
      await screen.findByLabelText("Название пространства"),
      "Orbital",
    );
    await actor.click(
      screen.getByRole("button", { name: "Создать пространство" }),
    );
    await workspaceRequestStarted;

    const controller = new AbortController();
    expect(await recoverSession(queryClient, user.id, controller.signal)).toBe(
      "valid",
    );
    expect(getSessionVersion(queryClient)).toBe(versionBeforeRecovery);

    releaseWorkspaceResponse();
    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith(
        "Пространство «Orbital» создано",
      );
      expect(push).toHaveBeenCalledWith(
        "/workspace-created-during-recovery/members",
      );
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: getWorkspacesControllerFindMineQueryKey(),
      });
    });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("сохраняет кэш при действительной сессии", async () => {
    let requests = 0;

    server.use(
      http.get(meUrl, () => {
        requests++;
        return HttpResponse.json(user);
      }),
    );

    const { queryClient, controller } = setup();
    const versionBeforeRecovery = getSessionVersion(queryClient);

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("valid");
    expect(requests).toBe(1);
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(previousChats);
    expect(getSessionVersion(queryClient)).toBe(versionBeforeRecovery);
  });

  it("не даёт поздней очистке затереть сессию, подтверждённую recovery", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));

    const { queryClient, controller } = setup();
    let releaseClear!: () => void;
    let clearStarted!: () => void;
    const clearGate = new Promise<void>((resolve) => {
      releaseClear = resolve;
    });
    const started = new Promise<void>((resolve) => {
      clearStarted = resolve;
    });
    const cancelQueries = queryClient.cancelQueries.bind(queryClient);
    let deferFirstCancel = true;
    vi.spyOn(queryClient, "cancelQueries").mockImplementation(
      async (filters) => {
        if (deferFirstCancel) {
          deferFirstCancel = false;
          clearStarted();
          await clearGate;
        }
        return cancelQueries(filters);
      },
    );

    const clearing = clearSession(queryClient);
    await started;
    expect(await recoverSession(queryClient, user.id, controller.signal)).toBe(
      "valid",
    );

    releaseClear();
    expect(await clearing).toBe(false);
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(previousChats);
  });

  it("очищает кэш при завершении сессии", async () => {
    server.use(http.get(meUrl, () => new HttpResponse(null, { status: 401 })));

    const { queryClient, controller } = setup();

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("expired");
    expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
    expect(queryClient.getQueryData(chatsQueryKey)).toBeUndefined();
  });

  it("обновляет сессию и очищает кэш при смене пользователя", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(otherUser)));

    const { queryClient, controller } = setup();

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("changed");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(otherUser);
    expect(queryClient.getQueryData(chatsQueryKey)).toBeUndefined();
  });

  it("не меняет владельца сессии, если recovery отменён во время очистки кэша", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(otherUser)));

    const { queryClient, controller } = setup();
    let releaseCancellation!: () => void;
    let cancellationStarted!: () => void;
    const cancellationGate = new Promise<void>((resolve) => {
      releaseCancellation = resolve;
    });
    const started = new Promise<void>((resolve) => {
      cancellationStarted = resolve;
    });
    const cancelQueries = queryClient.cancelQueries.bind(queryClient);
    let deferPrivateCancellation = true;
    vi.spyOn(queryClient, "cancelQueries").mockImplementation(
      async (filters) => {
        if (deferPrivateCancellation && filters?.predicate) {
          deferPrivateCancellation = false;
          cancellationStarted();
          await cancellationGate;
        }
        return cancelQueries(filters);
      },
    );

    const recovery = recoverSession(queryClient, user.id, controller.signal);
    await started;
    controller.abort();
    releaseCancellation();

    expect(await recovery).toBe("cancelled");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(previousChats);
  });

  it("сохраняет сессию и кэш при ошибке сервера", async () => {
    server.use(http.get(meUrl, () => new HttpResponse(null, { status: 500 })));

    const { queryClient, controller } = setup();

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("unavailable");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(previousChats);
  });

  it("не изменяет кэш при отменённой проверке", async () => {
    const { queryClient, controller } = setup();

    controller.abort();

    const result = await recoverSession(
      queryClient,
      user.id,
      controller.signal,
    );

    expect(result).toBe("cancelled");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(previousChats);
  });

  it("игнорирует устаревший ответ после смены пользователя", async () => {
    const requestStarted = Promise.withResolvers<void>();
    const responseReady = Promise.withResolvers<void>();

    server.use(
      http.get(meUrl, async () => {
        requestStarted.resolve();

        await responseReady.promise;

        return new HttpResponse(null, { status: 401 });
      }),
    );

    const { queryClient, controller } = setup();

    const pending = recoverSession(queryClient, user.id, controller.signal);

    await requestStarted.promise;

    const newChats = [{ id: "chat-2" }];

    queryClient.setQueryData(sessionQueryKey, otherUser);
    queryClient.setQueryData(chatsQueryKey, newChats);

    responseReady.resolve();

    expect(await pending).toBe("cancelled");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(otherUser);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(newChats);
  });

  it("сохраняет новую сессию при позднем 401 после повторного входа того же пользователя", async () => {
    const requestStarted = Promise.withResolvers<void>();
    const responseReady = Promise.withResolvers<void>();

    server.use(
      http.get(meUrl, async () => {
        requestStarted.resolve();

        await responseReady.promise;

        return new HttpResponse(null, { status: 401 });
      }),
    );

    const { queryClient, controller } = setup();

    const pending = recoverSession(queryClient, user.id, controller.signal);

    await requestStarted.promise;

    // Повторный вход того же пользователя.
    await storeSessionUser(queryClient, user);

    const newChats = [{ id: "chat-2" }];

    queryClient.setQueryData(chatsQueryKey, newChats);

    // Приходит ответ от проверки предыдущей сессии.
    responseReady.resolve();

    expect(await pending).toBe("cancelled");
    expect(queryClient.getQueryData(sessionQueryKey)).toEqual(user);
    expect(queryClient.getQueryData(chatsQueryKey)).toEqual(newChats);
  });

  it.each([
    { currentUser: null, expected: "expired" },
    { currentUser: otherUser, expected: "changed" },
  ])(
    "сохраняет публичный кэш при результате $expected",
    async ({ currentUser, expected }) => {
      server.use(
        http.get(meUrl, () =>
          currentUser
            ? HttpResponse.json(currentUser)
            : new HttpResponse(null, { status: 401 }),
        ),
      );

      const { queryClient, controller } = setup();
      const publicQueryKey = ["invite-preview"];
      const preview = { workspaceId: "workspace" };

      await queryClient.query({
        queryKey: publicQueryKey,
        queryFn: () => Promise.resolve(preview),
        meta: { visibility: "public" },
      });

      const result = await recoverSession(
        queryClient,
        user.id,
        controller.signal,
      );

      expect(result).toBe(expected);
      expect(queryClient.getQueryData(chatsQueryKey)).toBeUndefined();
      expect(queryClient.getQueryData(publicQueryKey)).toEqual(preview);
    },
  );
});
