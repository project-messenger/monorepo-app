/** Формирует ключ области основной переписки или ветки обсуждения. */
function getMessageScopeKey(
  conversationId: string,
  parentId: string | null = null,
): string {
  return parentId === null ? conversationId : `${conversationId}:${parentId}`;
}

export { getMessageScopeKey };
