"use client";

import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { TypingSetPayload } from "@app/shared";

import { sessionQueryKey, type User } from "@/shared/api";
import {
  getActiveConnection,
  useConnectionStore,
  type ActiveRealtimeConnection,
} from "@/shared/realtime";

import { setTyping } from "../../api/typing/set-typing";

const TYPING_IDLE_TIMEOUT_MS = 3_000;

type UseTypingOptions = {
  userId: string | undefined;
  conversationId: string;
  parentId?: string | null;
  enabled: boolean;
};

type ActiveTyping = {
  connection: ActiveRealtimeConnection;
  userId: string;
  payload: TypingSetPayload;
  timer?: ReturnType<typeof setTimeout>;
};

/** Управляет исходящим набором в основной переписке или ветке. */
function useTyping(options: UseTypingOptions) {
  const { userId, conversationId, parentId = null, enabled } = options;

  const queryClient = useQueryClient();

  const connectionStatus = useConnectionStore((state) => state.status);

  const activeTypingRef = useRef<ActiveTyping | null>(null);

  const finishTyping = useCallback(
    (notify: boolean) => {
      const active = activeTypingRef.current;

      if (!active) {
        return;
      }

      activeTypingRef.current = null;
      clearTimeout(active.timer);

      if (
        notify &&
        getActiveConnection() === active.connection &&
        queryClient.getQueryData<User | null>(sessionQueryKey)?.id ===
          active.userId
      ) {
        setTyping({
          ...active.payload,
          isTyping: false,
        });
      }
    },
    [queryClient],
  );

  const stopTyping = useCallback(() => {
    finishTyping(true);
  }, [finishTyping]);

  useEffect(() => {
    return stopTyping;
  }, [conversationId, parentId, userId, stopTyping]);

  useEffect(() => {
    if (!enabled || !userId || connectionStatus !== "connected") {
      finishTyping(false);
    }
  }, [enabled, userId, connectionStatus, finishTyping]);

  function handleTypingInput(text: string) {
    if (
      !enabled ||
      !userId ||
      connectionStatus !== "connected" ||
      queryClient.getQueryData<User | null>(sessionQueryKey)?.id !== userId
    ) {
      finishTyping(false);
      return;
    }

    if (!text.trim()) {
      stopTyping();
      return;
    }

    const connection = getActiveConnection();

    if (!connection) {
      finishTyping(false);
      return;
    }

    const previous = activeTypingRef.current;

    if (
      previous &&
      (previous.connection !== connection ||
        previous.userId !== userId ||
        previous.payload.conversationId !== conversationId ||
        previous.payload.parentId !== parentId)
    ) {
      stopTyping();
    }

    const payload: TypingSetPayload = {
      conversationId,
      parentId,
      isTyping: true,
    };

    if (setTyping(payload) && !activeTypingRef.current) {
      activeTypingRef.current = {
        connection,
        userId,
        payload,
      };
    }

    const active = activeTypingRef.current;

    if (!active) {
      return;
    }

    clearTimeout(active.timer);

    active.timer = setTimeout(stopTyping, TYPING_IDLE_TIMEOUT_MS);
  }

  return {
    handleTypingInput,
    stopTyping,
  };
}

export { useTyping };
