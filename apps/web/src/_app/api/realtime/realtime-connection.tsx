"use client";

import { useEffect } from "react";
import { useSession } from "@/shared/api";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ROUTES } from "@/shared/config";
import { setupRealtimeConnection } from "./connection/connection-lifecycle";

/** Управляет WebSocket-соединением авторизованного пользователя. */
function RealtimeConnection() {
  const { data: user } = useSession();
  const userId = user?.id;

  const queryClient = useQueryClient();
  const router = useRouter();

  useEffect(() => {
    if (!userId) {
      return;
    }

    return setupRealtimeConnection({
      userId,
      queryClient,
      onSessionExpired: () => router.replace(ROUTES.LOGIN),
    });
  }, [userId, queryClient, router]);

  return null;
}

export { RealtimeConnection };
