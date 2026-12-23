import type { DirectMessageUser, Message, User } from "@/shared/api";

/** Определяет имя автора сообщения по идентификатору пользователя. */
function getMessageAuthorName(
  userId: Message["userId"],
  currentUser: User | null | undefined,
  otherUser: DirectMessageUser,
): string {
  if (currentUser?.id === userId) {
    return currentUser.name;
  }

  if (otherUser.id === userId) {
    return otherUser.name;
  }

  return "Неизвестный пользователь";
}

export { getMessageAuthorName };
