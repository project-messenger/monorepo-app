"use client";

import { useEffect } from "react";

import { getMessageScopeKey } from "../message-scope-key";
import { useTypingStore } from "./typing-store";

type UseTypingUsersOptions = {
  conversationId: string;
  parentId?: string | null;
  enabled: boolean;
};

/** Возвращает печатающих пользователей открытой области переписки. */
function useTypingUsers(options: UseTypingUsersOptions) {
  const { conversationId, parentId = null, enabled } = options;

  const scopeKey = getMessageScopeKey(conversationId, parentId);

  const typingUsers = useTypingStore(
    (state) => state.typingUsersByScope[scopeKey],
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }

    return useTypingStore.getState().registerScope(conversationId, parentId);
  }, [conversationId, parentId, enabled]);

  return enabled ? typingUsers : undefined;
}

export { useTypingUsers };
