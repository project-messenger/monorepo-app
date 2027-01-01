import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { cn } from "@/shared/lib/utils";
import { Typography } from "@/shared/ui/typography";

import {
  DIRECT_MESSAGE_DEMO_ENTRIES,
  THREAD_DEMO_ENTRIES,
} from "../../config/demo-messages";
import { MessageList } from "../messages/message-list/message-list";
import { MessageComposer } from "../message-composer/message-composer";
import { ThreadPanel } from "../thread/thread-panel";
import { DirectMessageBody } from "./direct-message-body";
import { TypingIndicator } from "./typing-indicator";
import { MessageItem } from "../messages/message-item/message-item";
import { ThreadRepliesSeparator } from "../thread/thread-replies-separator";

type DirectMessageBodyPreviewProps = {
  initialThreadOpen?: boolean;
  theme?: "light" | "dark";
  readOnly?: boolean;
  typingIn?: "none" | "direct" | "thread" | "both";
};

function DirectMessageBodyPreview(props: DirectMessageBodyPreviewProps) {
  const {
    initialThreadOpen = false,
    theme = "light",
    readOnly = false,
    typingIn = "none",
  } = props;

  const showDirectTyping =
    !readOnly && (typingIn === "direct" || typingIn === "both");

  const showThreadTyping =
    !readOnly && (typingIn === "thread" || typingIn === "both");

  const [openThreadId, setOpenThreadId] = useState<string | null>(
    initialThreadOpen ? "message-3" : null,
  );

  const threadRoot = DIRECT_MESSAGE_DEMO_ENTRIES.find(
    (entry) => entry.type === "message" && entry.id === openThreadId,
  );

  const entries = DIRECT_MESSAGE_DEMO_ENTRIES.map((entry) =>
    entry.type === "message"
      ? {
          ...entry,
          item: {
            ...entry.item,
            isThreadSelected: entry.id === openThreadId,
            onOpenThread:
              !readOnly || (entry.item.replyCount ?? 0) > 0
                ? () => setOpenThreadId(entry.id)
                : undefined,
          },
        }
      : entry,
  );

  function renderComposer(variant: "direct" | "thread") {
    return (
      <div className="flex flex-col gap-2">
        {readOnly && (
          <Typography variant="body-small" className="text-muted-foreground">
            Переписка доступна только для чтения.
          </Typography>
        )}

        <MessageComposer
          variant={variant}
          placeholder={
            variant === "thread" ? "Ответить в ветке…" : "Сообщение…"
          }
          disabled={readOnly}
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex h-dvh min-h-0 flex-col bg-background",
        theme === "dark" && "dark",
      )}
    >
      <DirectMessageBody
        thread={
          threadRoot?.type === "message" ? (
            <ThreadPanel
              key={threadRoot.id}
              history={
                <MessageList
                  entries={
                    threadRoot.item.replyCount ? THREAD_DEMO_ENTRIES : []
                  }
                  header={
                    <div className="flex min-w-0 flex-1 flex-col gap-6">
                      <MessageItem
                        authorName={threadRoot.item.authorName}
                        message={threadRoot.item.message}
                      />

                      <ThreadRepliesSeparator
                        count={threadRoot.item.replyCount ?? 0}
                      />
                    </div>
                  }
                />
              }
              composer={
                <>
                  {showThreadTyping && <TypingIndicator name="Максим Волков" />}
                  {renderComposer("thread")}
                </>
              }
              onClose={() => setOpenThreadId(null)}
            />
          ) : undefined
        }
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 rounded-sm bg-surface p-6 text-surface-foreground">
          <MessageList entries={entries} startAtBottom />

          {showDirectTyping && <TypingIndicator name="Максим Волков" />}

          {renderComposer("direct")}
        </div>
      </DirectMessageBody>
    </div>
  );
}

const meta = {
  title: "Pages/Direct Messages/Body",
  component: DirectMessageBodyPreview,
  parameters: {
    layout: "fullscreen",
  },
  argTypes: {
    initialThreadOpen: {
      control: false,
    },
    typingIn: {
      control: "radio",
      options: ["none", "direct", "thread", "both"],
    },
    theme: {
      control: "radio",
      options: ["light", "dark"],
    },
  },
} satisfies Meta<typeof DirectMessageBodyPreview>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithThread: Story = {
  args: {
    initialThreadOpen: true,
  },
};

export const ReadOnly: Story = {
  args: {
    initialThreadOpen: true,
    readOnly: true,
  },
};

export const TypingInDirectMessage: Story = {
  args: {
    typingIn: "direct",
  },
};

export const TypingInThread: Story = {
  args: {
    initialThreadOpen: true,
    typingIn: "thread",
  },
};

export const TypingInBoth: Story = {
  args: {
    initialThreadOpen: true,
    typingIn: "both",
  },
};
