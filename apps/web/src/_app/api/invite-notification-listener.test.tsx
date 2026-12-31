import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NotificationChanged } from "@app/shared";
import type { ExternalToast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getNotificationsControllerFindMineQueryKey } from "@/shared/api";

import { InviteNotificationListener } from "./invite-notification-listener";

const mocks = vi.hoisted(() => ({
  getSocket: vi.fn(),
  getActiveConnection: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  list: vi.fn(),
  markRead: vi.fn(),
  push: vi.fn(),
  usePathname: vi.fn(),
  showToast: vi.fn<(message: string, options: ExternalToast) => void>(),
  dismiss: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/shared/realtime", () => ({
  getSocket: mocks.getSocket,
  getActiveConnection: mocks.getActiveConnection,
}));
vi.mock("next/navigation", () => {
  const router = { push: mocks.push };
  return { useRouter: () => router, usePathname: mocks.usePathname };
});
vi.mock("@/features/auth", () => ({
  useAuth: () => ({ data: { id: "user" } }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(mocks.showToast, {
    dismiss: mocks.dismiss,
    error: mocks.error,
  }),
}));
vi.mock("@/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/api")>()),
  notificationsControllerFindMine: mocks.list,
  notificationsControllerMarkRead: mocks.markRead,
}));

const invitationId = "invitation";
const notificationId = "notification";
const readAt = "2026-12-21T18:00:00Z";
const notification = {
  id: notificationId,
  type: "workspace_invitation",
  readAt: null,
  data: { invitationId, workspace: { name: "Команда" } },
};
const notificationsKey = getNotificationsControllerFindMineQueryKey();

function renderListener(alreadyConnected = false) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const connection = {
    socket: mocks,
    isCurrent: () => mocks.getActiveConnection() === connection,
  };
  if (alreadyConnected) mocks.getActiveConnection.mockReturnValue(connection);
  const listener = () => (
    <QueryClientProvider client={client}>
      <InviteNotificationListener />
    </QueryClientProvider>
  );
  const { rerender, unmount } = render(listener());
  mocks.getActiveConnection.mockReturnValue(connection);
  const onChange = mocks.on.mock.calls.find(
    ([event]) => event === "notification:changed",
  )?.[1] as (event: NotificationChanged) => void;
  const onConnect = mocks.on.mock.calls.find(
    ([event]) => event === "connect",
  )?.[1] as () => void;
  const onDisconnect = mocks.on.mock.calls.find(
    ([event]) => event === "disconnect",
  )?.[1] as () => void;
  return {
    client,
    onChange,
    onConnect,
    onDisconnect,
    invalidate,
    unmount,
    rerender: () => rerender(listener()),
  };
}

function clickView() {
  const action = mocks.showToast.mock.calls[0][1].action;
  if (!action || typeof action !== "object" || !("onClick" in action)) {
    throw new Error("Missing toast action");
  }
  render(<button onClick={action.onClick}>{action.label}</button>);
  fireEvent.click(screen.getByRole("button", { name: "Посмотреть" }));
}

describe("InviteNotificationListener", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSocket.mockReturnValue(mocks);
    mocks.getActiveConnection.mockReturnValue(undefined);
    mocks.usePathname.mockReturnValue("/studio/members");
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    mocks.list.mockResolvedValue([notification]);
    mocks.markRead.mockResolvedValue({ id: notificationId, readAt });
  });

  afterEach(() => vi.restoreAllMocks());

  it("refreshes both lists when it mounts on an active connection and on reconnect", async () => {
    const { onConnect, onDisconnect, invalidate } = renderListener(true);
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));

    onDisconnect();
    onConnect();

    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["/api/invitations"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: notificationsKey });
  });

  it("removes only its own handlers and leaves the shared socket connected", () => {
    const { onChange, onConnect, onDisconnect, unmount } = renderListener();

    unmount();

    expect(mocks.off.mock.calls).toEqual([
      ["notification:changed", onChange],
      ["connect", onConnect],
      ["disconnect", onDisconnect],
    ]);
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it("refreshes the lists without showing a toast in a background tab", async () => {
    vi.mocked(document.hasFocus).mockReturnValue(false);
    const { onChange, invalidate } = renderListener();
    onChange({
      kind: "created",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });

    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it.each(["/overview", "/overview/"])(
    "refreshes the invitations on %s without showing a toast",
    async (pathname) => {
      mocks.usePathname.mockReturnValue(pathname);
      const { onChange, invalidate } = renderListener();
      onChange({
        kind: "created",
        type: "workspace_invitation",
        notificationId,
        invitationId,
      });

      await waitFor(() =>
        expect(invalidate).toHaveBeenCalledWith({
          queryKey: ["/api/invitations"],
        }),
      );
      expect(mocks.list).not.toHaveBeenCalled();
      expect(mocks.showToast).not.toHaveBeenCalled();
    },
  );

  it("dismisses an existing toast on entering the overview without reconnecting", async () => {
    const { onChange, rerender } = renderListener();
    onChange({
      kind: "created",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());

    mocks.usePathname.mockReturnValue("/overview");
    rerender();

    expect(mocks.dismiss).toHaveBeenCalledWith(invitationId);
    expect(mocks.markRead).not.toHaveBeenCalled();
    expect(mocks.getSocket).toHaveBeenCalledOnce();
  });

  it("opens /overview and marks the notification read through the toast action", async () => {
    const { client, onChange, invalidate } = renderListener();
    onChange({
      kind: "created",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });

    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());
    const [[message]] = mocks.showToast.mock.calls;
    expect(message).toBe("Вас пригласили в «Команда»");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["/api/invitations"] });
    client.setQueryData(notificationsKey, [notification]);
    clickView();
    expect(mocks.push).toHaveBeenCalledWith("/overview");
    expect(mocks.markRead).toHaveBeenCalledWith(notificationId);
    await waitFor(() =>
      expect(client.getQueryData(notificationsKey)).toEqual([
        { ...notification, readAt },
      ]),
    );
    expect(invalidate).toHaveBeenCalledTimes(2);

    onChange({
      kind: "read",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3));
    expect(invalidate).toHaveBeenLastCalledWith({ queryKey: notificationsKey });
  });

  it("keeps the confirmed read time when an earlier GET completes after the PATCH", async () => {
    const { client, onChange } = renderListener();
    onChange({
      kind: "created",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());

    const response = Promise.withResolvers<(typeof notification)[]>();
    const get = vi.fn(() => response.promise);
    const fetch = client.fetchQuery({
      queryKey: notificationsKey,
      queryFn: get,
    });
    const joinFetch = vi.spyOn(client, "fetchQuery");
    clickView();
    await waitFor(() => expect(joinFetch).toHaveBeenCalledOnce());
    response.resolve([notification]);
    await fetch;

    await waitFor(() =>
      expect(client.getQueryData(notificationsKey)).toEqual([
        { ...notification, readAt },
      ]),
    );
    expect(get).toHaveBeenCalledOnce();
    expect(mocks.list).toHaveBeenCalledOnce();
  });

  it("refreshes only notifications and shows no invitation toast on mention changes", async () => {
    const { onChange, invalidate } = renderListener();
    const mention = {
      kind: "created" as const,
      type: "mention" as const,
      notificationId: "mention-notification",
      conversationId: "conversation",
      messageId: "42",
      rootMessageId: null,
    };
    onChange(mention);
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: notificationsKey });
    expect(invalidate).not.toHaveBeenCalledWith({
      queryKey: ["/api/invitations"],
    });
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();

    onChange({ ...mention, kind: "removed" });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
    expect(mocks.dismiss).not.toHaveBeenCalled();
  });

  it("reports a failed attempt to mark the notification as read", async () => {
    mocks.markRead.mockRejectedValueOnce(new Error("Offline"));
    const { onChange } = renderListener();
    onChange({
      kind: "created",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });

    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());
    clickView();

    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());
  });

  it("dismisses the toast and refreshes the lists when the invitation is removed", async () => {
    const { onChange, invalidate } = renderListener();
    onChange({
      kind: "created",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());

    onChange({
      kind: "removed",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });

    expect(mocks.dismiss).toHaveBeenCalledWith(invitationId);
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
  });

  it("dismisses on Later and refreshes the list on changes from other tabs", async () => {
    const { onChange, invalidate } = renderListener();
    onChange({
      kind: "created",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });

    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());
    const cancel = mocks.showToast.mock.calls[0][1].cancel;
    if (!cancel || typeof cancel !== "object" || !("onClick" in cancel)) {
      throw new Error("Missing toast cancel action");
    }
    expect(cancel.label).toBe("Позже");
    render(<button onClick={cancel.onClick}>{cancel.label}</button>);
    fireEvent.click(screen.getByRole("button", { name: "Позже" }));
    expect(mocks.dismiss).toHaveBeenCalledWith(invitationId);
    expect(mocks.markRead).not.toHaveBeenCalled();

    onChange({
      kind: "read",
      type: "workspace_invitation",
      notificationId,
      invitationId,
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3));
    expect(mocks.showToast).toHaveBeenCalledOnce();
  });
});
