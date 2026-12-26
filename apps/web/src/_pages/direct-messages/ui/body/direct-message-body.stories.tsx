import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { cn } from "@/shared/lib/utils";

import {
  DIRECT_MESSAGE_DEMO_ENTRIES,
  THREAD_DEMO_ENTRIES,
} from "../../config/demo-messages";
import { MessageList } from "../messages/message-list/message-list";
import { MessageComposer } from "../message-composer/message-composer";
import { ThreadPanel } from "../thread/thread-panel";
import { DirectMessageBody } from "./direct-message-body";
import { TypingIndicator } from "./typing-indicator";

type DirectMessageBodyPreviewProps = {
  initialThreadOpen?: boolean;
  theme?: "light" | "dark";
};

function DirectMessageBodyPreview(props: DirectMessageBodyPreviewProps) {
  const { initialThreadOpen = false, theme = "light" } = props;

  const [isThreadOpen, setIsThreadOpen] = useState(initialThreadOpen);

  return (
    <div
      className={cn(
        "flex h-dvh min-h-0 flex-col bg-background",
        theme === "dark" && "dark",
      )}
    >
      <DirectMessageBody
        thread={
          isThreadOpen ? (
            <ThreadPanel
              history={<MessageList entries={THREAD_DEMO_ENTRIES} />}
              composer={
                <MessageComposer
                  variant="thread"
                  placeholder="Ответить в ветке…"
                />
              }
              onClose={() => setIsThreadOpen(false)}
            />
          ) : undefined
        }
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 rounded-sm bg-surface p-6 text-surface-foreground">
          <MessageList entries={DIRECT_MESSAGE_DEMO_ENTRIES} startAtBottom />

          <TypingIndicator name="Максим Волков" />

          <MessageComposer placeholder="Сообщение…" />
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
