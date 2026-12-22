"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SendMessagePayload } from "@app/shared";

import { sendChatMessage } from "@/shared/api";

import { messageSendErrorMessage } from "./messages";

function useChatSend() {
  const queryClient = useQueryClient();
  const [isPending, setIsPending] = useState(false);

  async function send(payload: SendMessagePayload): Promise<string | null> {
    setIsPending(true);
    try {
      const ack = await sendChatMessage(payload);
      if (!ack.ok) {
        return messageSendErrorMessage(ack.error);
      }
      const base = `/api/conversations/${payload.conversationId}/messages`;
      await queryClient.invalidateQueries({
        predicate: (query) => {
          const key = query.queryKey[0];
          return (
            typeof key === "string" &&
            (key === base || key.startsWith(`${base}/`))
          );
        },
      });
      return null;
    } catch (error) {
      return messageSendErrorMessage(error);
    } finally {
      setIsPending(false);
    }
  }

  return { send, isPending };
}

export { useChatSend };
