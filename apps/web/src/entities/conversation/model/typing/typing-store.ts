"use client";

import type { TypingChangedPayload } from "@app/shared";
import { create } from "zustand";

import { getMessageScopeKey } from "../message-scope-key";

const TYPING_TIMEOUT_MS = 6_000;

type TypingTimer = ReturnType<typeof setTimeout>;

type TypingScope = {
  consumers: number;
  timers: Map<string, TypingTimer>;
};

type TypingStore = {
  typingUsersByScope: Partial<Record<string, readonly string[]>>;

  registerScope: (
    conversationId: string,
    parentId?: string | null,
  ) => () => void;

  applyTypingEvent: (payload: TypingChangedPayload) => void;

  clearAll: () => void;
};

/** Хранилище эфемерного состояния набора в переписках и ветках. */
const useTypingStore = create<TypingStore>()((set, get) => {
  const scopes = new Map<string, TypingScope>();

  function clearScopeTimers(scope: TypingScope) {
    for (const timer of scope.timers.values()) {
      clearTimeout(timer);
    }

    scope.timers.clear();
  }

  function removeTypingUser(scopeKey: string, userId: string) {
    const scope = scopes.get(scopeKey);

    if (!scope) {
      return;
    }

    clearTimeout(scope.timers.get(userId));
    scope.timers.delete(userId);

    const users = get().typingUsersByScope[scopeKey];

    if (!users?.includes(userId)) {
      return;
    }

    const remainingUsers = users.filter((id) => id !== userId);
    const typingUsersByScope = { ...get().typingUsersByScope };

    if (remainingUsers.length > 0) {
      typingUsersByScope[scopeKey] = remainingUsers;
    } else {
      delete typingUsersByScope[scopeKey];
    }

    set({ typingUsersByScope });
  }

  return {
    typingUsersByScope: {},

    registerScope: (conversationId, parentId) => {
      const scopeKey = getMessageScopeKey(conversationId, parentId);

      const scope = scopes.get(scopeKey) ?? {
        consumers: 0,
        timers: new Map<string, TypingTimer>(),
      };

      scope.consumers += 1;
      scopes.set(scopeKey, scope);

      let released = false;

      return () => {
        if (released) {
          return;
        }

        released = true;
        scope.consumers -= 1;

        if (scope.consumers > 0) {
          return;
        }

        clearScopeTimers(scope);
        scopes.delete(scopeKey);

        const typingUsersByScope = {
          ...get().typingUsersByScope,
        };

        delete typingUsersByScope[scopeKey];

        set({ typingUsersByScope });
      };
    },

    applyTypingEvent: (payload) => {
      const { conversationId, parentId, userId, isTyping } = payload;

      const scopeKey = getMessageScopeKey(conversationId, parentId);
      const scope = scopes.get(scopeKey);

      if (!scope) {
        return;
      }

      if (!isTyping) {
        removeTypingUser(scopeKey, userId);
        return;
      }

      clearTimeout(scope.timers.get(userId));

      const timer = setTimeout(() => {
        removeTypingUser(scopeKey, userId);
      }, TYPING_TIMEOUT_MS);

      scope.timers.set(userId, timer);

      const users = get().typingUsersByScope[scopeKey] ?? [];

      if (users.includes(userId)) {
        return;
      }

      set({
        typingUsersByScope: {
          ...get().typingUsersByScope,
          [scopeKey]: [...users, userId],
        },
      });
    },

    clearAll: () => {
      for (const scope of scopes.values()) {
        clearScopeTimers(scope);
      }

      set({ typingUsersByScope: {} });
    },
  };
});

export { useTypingStore };
