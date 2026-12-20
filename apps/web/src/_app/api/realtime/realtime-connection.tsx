"use client";

import { useEffect } from "react";
import { useAuth } from "@/features/auth";
import { useQueryClient } from "@tanstack/react-query";
import { setupRealtimeConnection } from "./connection/connection-lifecycle";

/** Управляет WebSocket-соединением авторизованного пользователя. */
function RealtimeConnection() {
  const { data: user } = useAuth();
  const userId = user?.id;

  const queryClient = useQueryClient();

  useEffect(() => {
    if (!userId) {
      return;
    }

    return setupRealtimeConnection({
      userId,
      queryClient,
    });
  }, [userId, queryClient]);

  return null;
}

export { RealtimeConnection };
