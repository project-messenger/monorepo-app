"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient, type QueryFilters } from "@tanstack/react-query";
import { toast } from "sonner";
import type { NotificationChanged } from "@app/shared";

import { useAuth } from "@/features/auth";
import {
  ApiError,
  getInvitationsControllerFindMineQueryKey,
  getNotificationsControllerFindMineQueryKey,
  getNotificationsControllerFindMineQueryOptions,
  notificationsControllerFindMine,
  notificationsControllerMarkRead,
  type Notification,
  type NotificationRead,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import {
  getActiveConnection,
  getSocket,
  type ActiveRealtimeConnection,
} from "@/shared/realtime";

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

    const socket = getSocket();
    const invitations = {
      queryKey: getInvitationsControllerFindMineQueryKey(),
    };
    const notificationList = {
      queryKey: getNotificationsControllerFindMineQueryKey(),
    };
    const pending = new Map<string, AbortController>();
    const displayed = new Set<string>();
    let stopped = false;

    async function refreshLists(
      connection: ActiveRealtimeConnection,
      lists: QueryFilters[] = [invitations, notificationList],
    ) {
      // Invalidation can reuse the first in-flight request if the cache is empty.
      await Promise.all(lists.map((list) => queryClient.cancelQueries(list)));
      if (stopped || !connection.isCurrent()) return;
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

    async function showInvitation(
      connection: ActiveRealtimeConnection,
      invitationId: string,
    ) {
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
          (item) =>
            item.type === "workspace_invitation" &&
            item.data.invitationId === invitationId &&
            !item.readAt,
        );
        if (
          !notification ||
          notification.type !== "workspace_invitation" ||
          request.signal.aborted ||
          !connection.isCurrent() ||
          !canShowToast()
        )
          return;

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

    function onChange(change: NotificationChanged) {
      const connection = getActiveConnection();
      if (connection?.socket !== socket) return;

      // Invitation toasts only react to invitation notifications; a mention
      // notification refreshes the notifications list (no mention UI yet).
      const invitation = change.type === "workspace_invitation";
      void refreshLists(
        connection,
        invitation && change.kind !== "read" ? undefined : [notificationList],
      );
      if (!invitation) return;
      if (change.kind === "created") {
        void showInvitation(connection, change.invitationId);
      } else {
        dismiss(change.invitationId);
      }
    }

    function onConnect() {
      const connection = getActiveConnection();
      if (connection?.socket === socket) void refreshLists(connection);
    }

    socket.on("notification:changed", onChange);
    socket.on("connect", onConnect);
    socket.on("disconnect", resetToasts);
    onConnect();

    return () => {
      stopped = true;
      resetToastsRef.current = null;
      socket.off("notification:changed", onChange);
      socket.off("connect", onConnect);
      socket.off("disconnect", resetToasts);
      resetToasts();
    };
  }, [queryClient, router, userId]);

  return null;
}
