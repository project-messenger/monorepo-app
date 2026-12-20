import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IncomingInvitation } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { useWorkspaceInvitationsDialog } from "./use-workspace-invitations-dialog";

const { push, onOpenChange, toastSuccess, toastError } = vi.hoisted(() => ({
  push: vi.fn(),
  onOpenChange: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const base = `${API_URL}/api`;
const invitation: IncomingInvitation = {
  id: "invitation",
  workspace: { id: "studio", name: "Studio" },
  role: "member",
  createdAt: "2026-12-01T10:00:00Z",
};

function setup(props?: {
  onAcceptInvitation?: (invitation: IncomingInvitation) => void;
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const { result } = renderHook(
    () => useWorkspaceInvitationsDialog({ onOpenChange, ...props }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    },
  );

  return result;
}

beforeEach(() => {
  push.mockReset();
  onOpenChange.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
  server.use(
    http.get(`${base}/invitations`, () => HttpResponse.json([invitation])),
  );
});

describe("useWorkspaceInvitationsDialog", () => {
  it("принятие приглашения переходит в принятое пространство", async () => {
    server.use(
      http.post(`${base}/invitations/invitation/accept`, () =>
        HttpResponse.json({ id: "studio", name: "Studio", role: "member" }),
      ),
    );
    const result = setup();
    await waitFor(() => expect(result.current.invitations).toHaveLength(1));

    await act(async () => {
      await result.current.handleAcceptInvitation(invitation);
    });

    expect(push).toHaveBeenCalledWith("/studio/members");
    expect(toastSuccess).toHaveBeenCalledWith(
      expect.stringContaining("Studio"),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("свой обработчик принятия отменяет переход", async () => {
    const onAcceptInvitation = vi.fn();
    const result = setup({ onAcceptInvitation });
    await waitFor(() => expect(result.current.invitations).toHaveLength(1));

    await act(async () => {
      await result.current.handleAcceptInvitation(invitation);
    });

    expect(push).not.toHaveBeenCalled();
    expect(onAcceptInvitation).toHaveBeenCalledWith(invitation);
  });

  it("отклонение приглашения не переходит в пространство", async () => {
    server.use(
      http.post(
        `${base}/invitations/invitation/decline`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const result = setup();
    await waitFor(() => expect(result.current.invitations).toHaveLength(1));

    await act(async () => {
      await result.current.handleDeclineInvitation(invitation);
    });

    expect(push).not.toHaveBeenCalled();
  });
});
