import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getInvitationsControllerFindMineQueryKey,
  getWorkspacesControllerFindMineQueryKey,
} from "@/shared/api";
import type { IncomingInvitation } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { WorkspaceInvitationsNotice } from "./workspace-invitations-notice";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

import { toast } from "sonner";

const invitationsUrl = `${API_URL}/api/invitations`;
const invitation = {
  id: "301c47e1-9ae8-4dc7-b833-48bcd8d7f63b",
  workspace: {
    id: "83b48883-c76f-4378-b753-4bcde55be25d",
    name: "Orbital",
  },
  role: "member",
  createdAt: "2026-11-18T10:30:00.000Z",
} satisfies IncomingInvitation;
const otherInvitation = {
  ...invitation,
  id: "1b1486bb-9bc5-47fa-8a3c-f84ff65bf784",
  workspace: {
    id: "b55a10b1-a59b-4b3b-8fe1-fbcb3f32d665",
    name: "Studio",
  },
  role: "admin",
} satisfies IncomingInvitation;
const acceptedWorkspace = {
  id: invitation.workspace.id,
  name: invitation.workspace.name,
  role: "member",
};

function renderNotice(invitations: IncomingInvitation[]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClient.setQueryData(
    getInvitationsControllerFindMineQueryKey(),
    invitations,
  );

  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceInvitationsNotice />
    </QueryClientProvider>,
  );

  return queryClient;
}

function renderNoticeFromApi() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60 * 1000 } },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceInvitationsNotice />
    </QueryClientProvider>,
  );

  return queryClient;
}

async function expectProcessedInvitationRemovedWhenRefreshFails({
  action,
  buttonName,
  successMessage,
  response,
}: {
  action: "accept" | "decline";
  buttonName: "Принять" | "Отклонить";
  successMessage: string;
  response: () => Response;
}) {
  let invitationsRequestCount = 0;
  server.use(
    http.get(invitationsUrl, () => {
      invitationsRequestCount += 1;

      if (invitationsRequestCount === 1) {
        return HttpResponse.json([invitation, otherInvitation]);
      }

      return HttpResponse.json(
        { statusCode: 500, message: "Internal server error" },
        { status: 500 },
      );
    }),
    http.post(
      `${API_URL}/api/invitations/${invitation.id}/${action}`,
      response,
    ),
  );
  const user = userEvent.setup();
  renderNoticeFromApi();

  await user.click(
    await screen.findByRole("button", {
      name: /Вас пригласили в 2 пространства.*Посмотреть приглашения/,
    }),
  );
  const dialog = screen.getByRole("dialog");
  const processedInvitation = within(dialog)
    .getByRole("heading", { name: invitation.workspace.name })
    .closest("li");

  if (!processedInvitation) {
    throw new Error("Не найдена карточка обработанного приглашения");
  }

  await user.click(
    within(processedInvitation).getByRole("button", { name: buttonName }),
  );

  await waitFor(() => {
    expect(
      within(dialog).queryByRole("heading", {
        name: invitation.workspace.name,
      }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("heading", {
        name: otherInvitation.workspace.name,
      }),
    ).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith(successMessage);
    expect(toast.error).not.toHaveBeenCalled();
  });
  expect(invitationsRequestCount).toBe(2);
}

async function expectStaleInvitationRemoved({
  action,
  buttonName,
}: {
  action: "accept" | "decline";
  buttonName: "Принять" | "Отклонить";
}) {
  let invitationsRequestCount = 0;
  server.use(
    http.get(invitationsUrl, () => {
      invitationsRequestCount += 1;

      return HttpResponse.json(
        invitationsRequestCount === 1
          ? [invitation, otherInvitation]
          : [otherInvitation],
      );
    }),
    http.post(`${API_URL}/api/invitations/${invitation.id}/${action}`, () =>
      HttpResponse.json(
        { statusCode: 404, message: "Invitation not found" },
        { status: 404 },
      ),
    ),
  );
  const user = userEvent.setup();
  const queryClient = renderNoticeFromApi();
  const workspacesQueryKey = getWorkspacesControllerFindMineQueryKey();
  queryClient.setQueryData(workspacesQueryKey, []);

  await user.click(
    await screen.findByRole("button", {
      name: /Вас пригласили в 2 пространства.*Посмотреть приглашения/,
    }),
  );
  const dialog = screen.getByRole("dialog");
  const staleInvitation = within(dialog)
    .getByRole("heading", { name: invitation.workspace.name })
    .closest("li");

  if (!staleInvitation) {
    throw new Error("Не найдена карточка устаревшего приглашения");
  }

  await user.click(
    within(staleInvitation).getByRole("button", { name: buttonName }),
  );

  await waitFor(() => {
    expect(
      within(dialog).queryByRole("heading", {
        name: invitation.workspace.name,
      }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("heading", {
        name: otherInvitation.workspace.name,
      }),
    ).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith(
      "Приглашение больше не действует.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(queryClient.getQueryState(workspacesQueryKey)?.isInvalidated).toBe(
      true,
    );
  });
  expect(invitationsRequestCount).toBe(2);
}

describe("WorkspaceInvitationsNotice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    push.mockReset();
  });

  it("открывает список приглашений и закрывает модалку", async () => {
    const user = userEvent.setup();
    renderNotice([
      invitation,
      {
        ...invitation,
        id: "1b1486bb-9bc5-47fa-8a3c-f84ff65bf784",
        workspace: {
          id: "b55a10b1-a59b-4b3b-8fe1-fbcb3f32d665",
          name: "Studio",
        },
        role: "admin",
      },
    ]);

    await user.click(
      screen.getByRole("button", {
        name: /Вас пригласили в 2 пространства.*Посмотреть приглашения/,
      }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Приглашения в пространства",
      }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("heading", { name: "Orbital" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("heading", { name: "Studio" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Ваша роль: Участник")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Ваша роль: Администратор"),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("переносит длинное название пространства внутри карточки", async () => {
    const workspaceName = "A".repeat(100);
    const user = userEvent.setup();
    renderNotice([
      {
        ...invitation,
        workspace: { ...invitation.workspace, name: workspaceName },
      },
    ]);

    await user.click(
      screen.getByRole("button", {
        name: /Вас пригласили в 1 пространство.*Посмотреть приглашения/,
      }),
    );

    expect(
      within(screen.getByRole("dialog")).getByRole("heading", {
        name: workspaceName,
      }),
    ).toHaveClass("wrap-break-word");
  });

  it("блокирует действия до обновления списка после принятия приглашения", async () => {
    let remainingInvitations = [invitation, otherInvitation];
    let acceptWasCalled = false;
    let releaseRefresh!: () => void;
    let notifyRefreshStarted!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const refreshStarted = new Promise<void>((resolve) => {
      notifyRefreshStarted = resolve;
    });
    let invitationsRequestCount = 0;
    server.use(
      http.get(invitationsUrl, async () => {
        invitationsRequestCount += 1;

        if (invitationsRequestCount > 1) {
          notifyRefreshStarted();
          await refreshGate;
        }

        return HttpResponse.json(remainingInvitations);
      }),
      http.post(`${API_URL}/api/invitations/${invitation.id}/accept`, () => {
        acceptWasCalled = true;
        remainingInvitations = [otherInvitation];
        return HttpResponse.json(acceptedWorkspace);
      }),
    );
    const user = userEvent.setup();
    renderNoticeFromApi();

    await user.click(
      await screen.findByRole("button", {
        name: /Вас пригласили в 2 пространства.*Посмотреть приглашения/,
      }),
    );
    const dialog = screen.getByRole("dialog");
    const orbitalInvitation = within(dialog)
      .getByRole("heading", { name: "Orbital" })
      .closest("li");

    if (!orbitalInvitation) {
      throw new Error("Не найдена карточка приглашения Orbital");
    }

    await user.click(
      within(orbitalInvitation).getByRole("button", { name: "Принять" }),
    );

    await refreshStarted;
    expect(
      within(dialog).getByRole("button", { name: "Принять" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Отклонить" }),
    ).toBeDisabled();

    releaseRefresh();

    await waitFor(() => {
      expect(acceptWasCalled).toBe(true);
      expect(toast.success).toHaveBeenCalledWith(
        "Вы присоединились к пространству «Orbital»",
      );
      expect(
        screen.getByText(/Вас пригласили в 1 пространство/),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole("dialog")).queryByRole("heading", {
          name: "Orbital",
        }),
      ).not.toBeInTheDocument();
    });
  });

  it("принимает последнее приглашение, обновляет список и закрывает модалку", async () => {
    let remainingInvitations = [invitation];
    server.use(
      http.get(invitationsUrl, () => HttpResponse.json(remainingInvitations)),
      http.post(`${API_URL}/api/invitations/${invitation.id}/accept`, () => {
        remainingInvitations = [];
        return HttpResponse.json(acceptedWorkspace);
      }),
    );
    const user = userEvent.setup();
    const queryClient = renderNoticeFromApi();
    const workspacesQueryKey = getWorkspacesControllerFindMineQueryKey();
    queryClient.setQueryData(workspacesQueryKey, []);

    await user.click(
      await screen.findByRole("button", {
        name: /Вас пригласили в 1 пространство.*Посмотреть приглашения/,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Принять" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Вы присоединились к пространству «Orbital»",
      );
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /Вас пригласили/ }),
      ).not.toBeInTheDocument();
      expect(queryClient.getQueryState(workspacesQueryKey)?.isInvalidated).toBe(
        true,
      );
    });
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(`/${invitation.workspace.id}/members`),
    );
  });

  it("отклоняет приглашение и обновляет список", async () => {
    let remainingInvitations = [invitation];
    let declineWasCalled = false;
    server.use(
      http.get(invitationsUrl, () => HttpResponse.json(remainingInvitations)),
      http.post(`${API_URL}/api/invitations/${invitation.id}/decline`, () => {
        declineWasCalled = true;
        remainingInvitations = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderNoticeFromApi();

    await user.click(
      await screen.findByRole("button", {
        name: /Вас пригласили в 1 пространство.*Посмотреть приглашения/,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Отклонить" }));

    await waitFor(() => {
      expect(declineWasCalled).toBe(true);
      expect(toast.success).toHaveBeenCalledWith(
        "Приглашение в «Orbital» отклонено",
      );
      expect(
        screen.queryByRole("button", { name: /Вас пригласили/ }),
      ).not.toBeInTheDocument();
    });
  });

  it("убирает принятое приглашение из кэша, если обновление списка завершается ошибкой", async () => {
    await expectProcessedInvitationRemovedWhenRefreshFails({
      action: "accept",
      buttonName: "Принять",
      successMessage: "Вы присоединились к пространству «Orbital»",
      response: () => HttpResponse.json(acceptedWorkspace),
    });
  });

  it("убирает отклонённое приглашение из кэша, если обновление списка завершается ошибкой", async () => {
    await expectProcessedInvitationRemovedWhenRefreshFails({
      action: "decline",
      buttonName: "Отклонить",
      successMessage: "Приглашение в «Orbital» отклонено",
      response: () => new HttpResponse(null, { status: 204 }),
    });
  });

  it("убирает принятое в другой вкладке приглашение и обновляет список пространств при 404", async () => {
    await expectStaleInvitationRemoved({
      action: "accept",
      buttonName: "Принять",
    });
  });

  it("убирает отозванное в другой вкладке приглашение при 404", async () => {
    await expectStaleInvitationRemoved({
      action: "decline",
      buttonName: "Отклонить",
    });
  });

  it("оставляет модалку открытой и показывает ошибку, если принять приглашение не удалось", async () => {
    server.use(
      http.post(`${API_URL}/api/invitations/${invitation.id}/accept`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderNotice([invitation]);

    await user.click(
      screen.getByRole("button", {
        name: /Вас пригласили в 1 пространство.*Посмотреть приглашения/,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Принять" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Не удалось принять приглашение. Попробуйте ещё раз.",
      );
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });
  });

  it("оставляет модалку открытой и показывает ошибку, если отклонить приглашение не удалось", async () => {
    server.use(
      http.post(`${API_URL}/api/invitations/${invitation.id}/decline`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderNotice([invitation]);

    await user.click(
      screen.getByRole("button", {
        name: /Вас пригласили в 1 пространство.*Посмотреть приглашения/,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Отклонить" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Не удалось отклонить приглашение. Попробуйте ещё раз.",
      );
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });
  });
});
