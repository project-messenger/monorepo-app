"use client";

import { useMembersControllerFindAll, useSession } from "@/shared/api";

/** Данные участников пространства для выбора собеседника. */
function useDirectMessageMembers(
  workspaceId: string,
  open: boolean,
  search: string,
) {
  const session = useSession();
  const currentUserId = session.data?.id;

  const membersQuery = useMembersControllerFindAll(workspaceId, {
    query: {
      enabled: open && currentUserId !== undefined && !session.isError,
    },
  });

  const members =
    currentUserId === undefined
      ? []
      : (membersQuery.data ?? []).filter(
          (member) => member.userId !== currentUserId,
        );

  const normalizedSearch = search.trim().toLowerCase();

  const filteredMembers = members.filter((member) =>
    member.name.toLowerCase().includes(normalizedSearch),
  );

  const isSessionUnavailable = session.isError || currentUserId === undefined;

  const isLoading = isSessionUnavailable
    ? session.isPending || session.isFetching
    : membersQuery.isPending ||
      (membersQuery.isError && membersQuery.isFetching);
  const isError = !isLoading && (isSessionUnavailable || membersQuery.isError);

  function refetch() {
    if (isSessionUnavailable) {
      void session.refetch();
    } else {
      void membersQuery.refetch();
    }
  }

  return {
    filteredMembers,
    hasMembers: members.length > 0,
    isLoading,
    isError,
    refetch,
  };
}

export { useDirectMessageMembers };
