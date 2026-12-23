import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useConnectionStore, type ConnectionStatus } from "@/shared/realtime";

import { DirectMessageConnectionStatus } from "./connection-status";

const statuses: {
  status: ConnectionStatus;
  text: string;
}[] = [
  {
    status: "offline",
    text: "Нет соединения с сервером",
  },
  {
    status: "connecting",
    text: "Подключение к серверу…",
  },
  {
    status: "reconnecting",
    text: "Восстановление соединения…",
  },
];

describe("DirectMessageConnectionStatus", () => {
  afterEach(() => {
    cleanup();
    useConnectionStore.getState().setStatus("offline");
  });

  it.each(statuses)("отображает состояние $status", ({ status, text }) => {
    useConnectionStore.getState().setStatus(status);

    render(<DirectMessageConnectionStatus />);

    expect(screen.getByRole("status")).toHaveTextContent(text);
  });

  it("скрывает уведомление после восстановления соединения", () => {
    useConnectionStore.getState().setStatus("reconnecting");

    render(<DirectMessageConnectionStatus />);

    expect(screen.getByRole("status")).toBeVisible();

    act(() => {
      useConnectionStore.getState().setStatus("connected");
    });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
