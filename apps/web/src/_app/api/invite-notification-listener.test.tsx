import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NotificationChanged } from "@app/shared";
import type { ExternalToast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InviteNotificationListener } from "./invite-notification-listener";

const mocks = vi.hoisted(() => ({
  on: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  removeAllListeners: vi.fn(),
  list: vi.fn(),
  markRead: vi.fn(),
  push: vi.fn(),
  showToast: vi.fn<(message: string, options: ExternalToast) => void>(),
  dismiss: vi.fn(),
}));

vi.mock("socket.io-client", () => ({ io: () => mocks }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/features/auth", () => ({
  useAuth: () => ({ data: { id: "user" } }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(mocks.showToast, {
    dismiss: mocks.dismiss,
    error: vi.fn(),
  }),
}));
vi.mock("@/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/api")>()),
  notificationsControllerFindMine: mocks.list,
  notificationsControllerMarkRead: mocks.markRead,
}));

const invitationId = "invitation";
const notificationId = "notification";

function renderListener() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <InviteNotificationListener />
    </QueryClientProvider>,
  );
  const onChange = mocks.on.mock.calls.find(
    ([event]) => event === "notification:changed",
  )?.[1] as (event: NotificationChanged) => void;
  return { onChange, invalidate };
}

describe("InviteNotificationListener", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    mocks.list.mockResolvedValue([
      {
        id: notificationId,
        readAt: null,
        data: { invitationId, workspace: { name: "Команда" } },
      },
    ]);
    mocks.markRead.mockResolvedValue({ id: notificationId });
  });

  afterEach(() => vi.restoreAllMocks());

  it("opens /overview and marks the notification read through the toast action", async () => {
    const { onChange, invalidate } = renderListener();
    onChange({ kind: "created", invitationId });

    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());
    const [[message, options]] = mocks.showToast.mock.calls;
    expect(message).toBe("Вас пригласили в «Команда»");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["/api/invitations"] });
    const action = options.action;
    if (!action || typeof action !== "object" || !("onClick" in action)) {
      throw new Error("Missing toast action");
    }
    expect(action.label).toBe("Посмотреть");
    render(<button onClick={action.onClick}>{action.label}</button>);
    fireEvent.click(screen.getByRole("button", { name: "Посмотреть" }));
    expect(mocks.push).toHaveBeenCalledWith("/overview");
    expect(mocks.markRead).toHaveBeenCalledWith(notificationId);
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
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
    expect(mocks.showToast).toHaveBeenCalledOnce();
  });
});
