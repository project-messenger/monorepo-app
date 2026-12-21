import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NotificationChanged } from "@app/shared";
import type { ExternalToast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getNotificationsControllerFindMineQueryKey,
  sessionQueryKey,
} from "@/shared/api";
import { API_URL } from "@/shared/config";

import { InviteNotificationListener } from "./invite-notification-listener";

const mocks = vi.hoisted(() => ({
  io: vi.fn(),
  on: vi.fn(),
  active: false,
  connect: vi.fn(),
  disconnect: vi.fn(),
  removeAllListeners: vi.fn(),
  list: vi.fn(),
  markRead: vi.fn(),
  push: vi.fn(),
  usePathname: vi.fn(),
  showToast: vi.fn<(message: string, options: ExternalToast) => void>(),
  dismiss: vi.fn(),
  error: vi.fn(),
}));

vi.mock("socket.io-client", () => ({ io: mocks.io }));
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
  readAt: null,
  data: { invitationId, workspace: { name: "Команда" } },
};
const notificationsKey = getNotificationsControllerFindMineQueryKey();

function renderListener() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const listener = () => (
    <QueryClientProvider client={client}>
      <InviteNotificationListener />
    </QueryClientProvider>
  );
  const { rerender } = render(listener());
  const onChange = mocks.on.mock.calls.find(
    ([event]) => event === "notification:changed",
  )?.[1] as (event: NotificationChanged) => void;
  const onConnectError = mocks.on.mock.calls.find(
    ([event]) => event === "connect_error",
  )?.[1] as () => void;
  return {
    client,
    onChange,
    onConnectError,
    invalidate,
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
    mocks.active = false;
    mocks.io.mockReturnValue(mocks);
    mocks.usePathname.mockReturnValue("/studio/members");
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    mocks.list.mockResolvedValue([notification]);
    mocks.markRead.mockResolvedValue({ id: notificationId, readAt });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("connects to the configured API and schedules one retry for a refused socket", async () => {
    vi.useFakeTimers();
    const { client, onConnectError } = renderListener();
    client.setQueryData(sessionQueryKey, { id: "user" });
    const refetch = vi.spyOn(client, "refetchQueries").mockResolvedValue();
    expect(mocks.io).toHaveBeenCalledWith(API_URL, {
      transports: ["websocket"],
      autoConnect: false,
    });

    onConnectError();
    onConnectError();
    await vi.advanceTimersByTimeAsync(3000);

    expect(refetch).toHaveBeenCalledExactlyOnceWith({
      queryKey: sessionQueryKey,
    });
    expect(mocks.connect).toHaveBeenCalledTimes(2);
  });

  it("refreshes the lists without showing a toast in a background tab", async () => {
    vi.mocked(document.hasFocus).mockReturnValue(false);
    const { onChange, invalidate } = renderListener();
    onChange({ kind: "created", invitationId });

    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it.each(["/overview", "/overview/"])(
    "refreshes the invitations on %s without showing a toast",
    async (pathname) => {
      mocks.usePathname.mockReturnValue(pathname);
      const { onChange, invalidate } = renderListener();
      onChange({ kind: "created", invitationId });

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
    onChange({ kind: "created", invitationId });
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());

    mocks.usePathname.mockReturnValue("/overview");
    rerender();

    expect(mocks.dismiss).toHaveBeenCalledWith(invitationId);
    expect(mocks.markRead).not.toHaveBeenCalled();
    expect(mocks.connect).toHaveBeenCalledOnce();
  });

  it("opens /overview and marks the notification read through the toast action", async () => {
    const { client, onChange, invalidate } = renderListener();
    onChange({ kind: "created", invitationId });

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

    onChange({ kind: "read", invitationId });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3));
    expect(invalidate).toHaveBeenLastCalledWith({ queryKey: notificationsKey });
  });

  it("keeps the confirmed read time when an earlier GET completes after the PATCH", async () => {
    const { client, onChange } = renderListener();
    onChange({ kind: "created", invitationId });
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

  it("reports a failed attempt to mark the notification as read", async () => {
    mocks.markRead.mockRejectedValueOnce(new Error("Offline"));
    const { onChange } = renderListener();
    onChange({ kind: "created", invitationId });

    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());
    clickView();

    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());
  });

  it("dismisses the toast and refreshes the lists when the invitation is removed", async () => {
    const { onChange, invalidate } = renderListener();
    onChange({ kind: "created", invitationId });
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());

    onChange({ kind: "removed", invitationId });

    expect(mocks.dismiss).toHaveBeenCalledWith(invitationId);
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
  });

  it("dismisses on Later and refreshes the list on changes from other tabs", async () => {
    const { onChange, invalidate } = renderListener();
    onChange({ kind: "created", invitationId });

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

    onChange({ kind: "read", invitationId });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3));
    expect(mocks.showToast).toHaveBeenCalledOnce();
  });
});
