"use client";

import { useQueryClient } from "@tanstack/react-query";

import {
  getConversationsControllerFindDirectMessagesQueryKey,
  useConversationsControllerOpenDirectMessage,
} from "@/shared/api";

/** Создание или открытие личной переписки с обновлением списка. */
function useOpenDirectMessage() {
  const queryClient = useQueryClient();

  return useConversationsControllerOpenDirectMessage({
    mutation: {
      onSuccess: (_conversation, variables) =>
        queryClient.invalidateQueries({
          queryKey: getConversationsControllerFindDirectMessagesQueryKey(
            variables.id,
          ),
        }),
    },
  });
}

export { useOpenDirectMessage };
