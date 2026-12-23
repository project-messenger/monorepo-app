"use client";

import { cva } from "class-variance-authority";
import { LoaderCircle, RefreshCw, WifiOff } from "lucide-react";

import { useConnectionStore } from "@/shared/realtime";
import { Typography } from "@/shared/ui/typography";

const connectionStatusVariants = cva(
  "flex shrink-0 items-center gap-2 rounded-sm px-3 py-2",
  {
    variants: {
      status: {
        offline: "bg-warning-background text-warning-heading",
        connecting: "bg-muted text-muted-foreground",
        reconnecting: "bg-warning-background text-warning-heading",
      },
    },
  },
);

const STATUS_CONTENT = {
  offline: {
    icon: WifiOff,
    text: "Нет соединения с сервером",
  },
  connecting: {
    icon: LoaderCircle,
    text: "Подключение к серверу…",
  },
  reconnecting: {
    icon: RefreshCw,
    text: "Восстановление соединения…",
  },
};

/** Отображает состояние WebSocket-соединения. */
function DirectMessageConnectionStatus() {
  const status = useConnectionStore((state) => state.status);

  if (status === "connected") {
    return null;
  }

  const { icon: Icon, text } = STATUS_CONTENT[status];

  return (
    <div role="status" className={connectionStatusVariants({ status })}>
      <Icon aria-hidden className="size-4 shrink-0" />

      <Typography as="span" variant="body-small">
        {text}
      </Typography>
    </div>
  );
}

export { DirectMessageConnectionStatus };
