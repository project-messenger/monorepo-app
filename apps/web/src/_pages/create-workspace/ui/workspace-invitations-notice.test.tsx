import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useInvitationsControllerFindMine } from "@/shared/api";
import type { IncomingInvitation } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { WorkspaceInvitationsNotice } from "./workspace-invitations-notice";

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
const acceptedWorkspace = {
  id: invitation.workspace.id,
  name: invitation.workspace.name,
  role: "member",
};

function renderNotice(invitations: IncomingInvitation[]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceInvitationsNotice invitations={invitations} />
    </QueryClientProvider>,
  );

  return queryClient;
}

function NoticeFromApi() {
  const { data: invitations } = useInvitationsControllerFindMine();

  if (!invitations?.length) return null;

  return <WorkspaceInvitationsNotice invitations={invitations} />;
}

function renderNoticeFromApi() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <NoticeFromApi />
    </QueryClientProvider>,
  );

  return queryClient;
}

describe("WorkspaceInvitationsNotice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it("принимает приглашение, обновляет список и закрывает пустую модалку", async () => {
    let remainingInvitations = [invitation];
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
        remainingInvitations = [];
        return HttpResponse.json(acceptedWorkspace);
      }),
    );
    const user = userEvent.setup();
    renderNoticeFromApi();

    await user.click(
      await screen.findByRole("button", {
        name: /Вас пригласили в 1 пространство.*Посмотреть приглашения/,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Принять" }));

    await refreshStarted;
    expect(screen.getByRole("button", { name: "Принять" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Отклонить" })).toBeDisabled();

    releaseRefresh();

    await waitFor(() => {
      expect(acceptWasCalled).toBe(true);
      expect(toast.success).toHaveBeenCalledWith(
        "Вы присоединились к пространству «Orbital»",
      );
      expect(
        screen.queryByRole("button", { name: /Вас пригласили/ }),
      ).not.toBeInTheDocument();
    });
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
