"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient, type QueryFilters } from "@tanstack/react-query";
import { io, type Socket } from "socket.io-client";
import { toast } from "sonner";
import type {
  ClientToServerEvents,
  NotificationChanged,
  ServerToClientEvents,
} from "@app/shared";

import { useAuth } from "@/features/auth";
import {
  ApiError,
  getInvitationsControllerFindMineQueryKey,
  getNotificationsControllerFindMineQueryKey,
  getNotificationsControllerFindMineQueryOptions,
  notificationsControllerFindMine,
  notificationsControllerMarkRead,
  sessionQueryKey,
  type Notification,
  type NotificationRead,
} from "@/shared/api";
import { API_URL, ROUTES } from "@/shared/config";

export function InviteNotificationListener() {
  const { data: user } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const isOverview =
    pathname === ROUTES.OVERVIEW || pathname === `${ROUTES.OVERVIEW}/`;
  const canShowToast = useEffectEvent(() => !isOverview && document.hasFocus());
  const resetToastsRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (isOverview) resetToastsRef.current?.();
  }, [isOverview]);

  useEffect(() => {
    if (!userId) return;

    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(
      API_URL,
      { transports: ["websocket"], autoConnect: false },
    );
    const invitations = {
      queryKey: getInvitationsControllerFindMineQueryKey(),
    };
    const notificationList = {
      queryKey: getNotificationsControllerFindMineQueryKey(),
    };
    const pending = new Map<string, AbortController>();
    const displayed = new Set<string>();
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    async function refreshLists(
      lists: QueryFilters[] = [invitations, notificationList],
    ) {
      // Invalidation can reuse the first in-flight request if the cache is empty.
      await Promise.all(lists.map((list) => queryClient.cancelQueries(list)));
      if (stopped) return;
      await Promise.all(
        lists.map((list) => queryClient.invalidateQueries(list)),
      );
    }

    async function applyReadResult({ id, readAt }: NotificationRead) {
      if (stopped) return;
      // Reuse an in-flight GET so a response started before the PATCH cannot
      // write the old read state back over the confirmed timestamp.
      if (queryClient.isFetching(notificationList)) {
        await queryClient
          .fetchQuery(
            getNotificationsControllerFindMineQueryOptions({
              query: { staleTime: 0 },
            }),
          )
          .catch(() => undefined);
      }
      const state = queryClient.getQueryState(notificationList.queryKey);
      if (stopped || !state || state.isInvalidated) return;
      queryClient.setQueryData<Notification[]>(
        notificationList.queryKey,
        (list) =>
          list?.map((item) => (item.id === id ? { ...item, readAt } : item)),
        { updatedAt: state.dataUpdatedAt },
      );
    }

    function dismiss(invitationId: string) {
      pending.get(invitationId)?.abort();
      pending.delete(invitationId);
      if (displayed.delete(invitationId)) toast.dismiss(invitationId);
    }

    function resetToasts() {
      for (const id of pending.keys()) dismiss(id);
      for (const id of displayed) dismiss(id);
    }
    resetToastsRef.current = resetToasts;

    async function showInvitation(invitationId: string) {
      if (
        !canShowToast() ||
        pending.has(invitationId) ||
        displayed.has(invitationId)
      )
        return;

      const request = new AbortController();
      pending.set(invitationId, request);
      try {
        const notifications = await notificationsControllerFindMine({
          signal: request.signal,
        });
        const notification = notifications.find(
          (item) => item.data.invitationId === invitationId && !item.readAt,
        );
        if (!notification || request.signal.aborted || !canShowToast()) return;

        displayed.add(invitationId);
        toast(`Вас пригласили в «${notification.data.workspace.name}»`, {
          id: invitationId,
          action: {
            label: "Посмотреть",
            onClick: () => {
              dismiss(invitationId);
              router.push(ROUTES.OVERVIEW);
              void notificationsControllerMarkRead(notification.id)
                .then(applyReadResult)
                .catch((error: unknown) => {
                  if (
                    !stopped &&
                    !(error instanceof ApiError && error.status === 404)
                  ) {
                    toast.error("Не удалось отметить уведомление прочитанным.");
                  }
                });
            },
          },
          cancel: { label: "Позже", onClick: () => dismiss(invitationId) },
          onDismiss: () => displayed.delete(invitationId),
          onAutoClose: () => displayed.delete(invitationId),
        });
      } catch {
        // The list remains available through its normal HTTP query.
      } finally {
        if (pending.get(invitationId) === request) pending.delete(invitationId);
      }
    }

    function onChange({ kind, invitationId }: NotificationChanged) {
      void refreshLists(kind === "read" ? [notificationList] : undefined);
      if (kind === "created") {
        void showInvitation(invitationId);
      } else {
        dismiss(invitationId);
      }
    }

    function reconnectIfRefused() {
      if (socket.active || stopped || retryTimer !== undefined) return;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void queryClient
          .refetchQueries({ queryKey: sessionQueryKey })
          .then(() => {
            if (
              !stopped &&
              queryClient.getQueryData<{ id: string }>(sessionQueryKey)?.id ===
                userId
            ) {
              socket.connect();
            }
          });
      }, 3000);
    }

    socket.on("notification:changed", onChange);
    socket.on("connect", refreshLists);
    socket.on("connect_error", reconnectIfRefused);
    socket.on("disconnect", () => {
      resetToasts();
      reconnectIfRefused();
    });
    socket.connect();

    return () => {
      stopped = true;
      resetToastsRef.current = null;
      clearTimeout(retryTimer);
      socket.removeAllListeners();
      socket.disconnect();
      resetToasts();
    };
  }, [queryClient, router, userId]);

  return null;
}
