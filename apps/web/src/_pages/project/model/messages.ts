import {
  MESSAGE_TEXT_MAX_LENGTH,
  MessageTextSchema,
  type Message,
  type MessageError,
} from "@app/shared";

import { ApiError } from "@/shared/api";

export const MESSAGES_TEXTS = {
  title: "Обсуждение",
  channelLabel: "Канал",
  channelLoading: "Загружаем канал…",
  channelLoadError: "Не удалось загрузить канал",
  privateChannelBadge: "Закрытый канал",
  channelsLoading: "Загружаем каналы…",
  channelsError: "Не удалось загрузить каналы проекта",
  channelsEmpty: "В проекте пока нет доступных каналов",
  channelsRetry: "Повторить",
  messagesLoading: "Загружаем сообщения…",
  messagesError: "Не удалось загрузить сообщения",
  messagesEmpty: "Сообщений пока нет",
  messagesRetry: "Повторить",
  composerLabel: "Сообщение",
  composerPlaceholder: "Напишите сообщение…",
  replyComposerLabel: "Ответ в ветке",
  replyComposerPlaceholder: "Ответить в ветке…",
  sendLabel: "Отправить",
  sendingLabel: "Отправляем…",
  threadOpen: "Ответить",
  threadReplies: (count: number) => `Ветка (${count})`,
  threadTitle: "Ветка",
  threadClose: "Закрыть ветку",
  threadLoading: "Загружаем ответы…",
  threadError: "Не удалось загрузить ответы",
  threadEmpty: "В ветке пока нет ответов",
  integrationAuthor: "GitHub",
  ownAuthor: "Вы",
  otherAuthor: "Участник",
  textRequired: "Введите сообщение",
  textTooLong: `Сообщение не длиннее ${MESSAGE_TEXT_MAX_LENGTH} символов`,
  loadMore: "Загрузить ещё",
  loadingMore: "Загружаем ещё…",
  threadOldRepliesNote: "Показаны последние ответы",
  channelsHidden:
    "Закрытые каналы, в которых вы не состоите, недоступны для чтения.",
  noMemberChannels: "Нет каналов, в которых вы можете читать сообщения.",
} as const;

export function threadActionLabel(action: string, text: string): string {
  const excerpt = text.length > 60 ? `${text.slice(0, 59)}…` : text;
  return `${action}: ${excerpt}`;
}

export function messageAuthorLabel(
  message: Message,
  currentUserId: string | undefined,
): string {
  if (message.kind === "integration") return MESSAGES_TEXTS.integrationAuthor;
  if (message.kind === "system") return "";
  return message.userId !== null && message.userId === currentUserId
    ? MESSAGES_TEXTS.ownAuthor
    : MESSAGES_TEXTS.otherAuthor;
}

export function formatMessageTime(iso: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function validateMessageText(
  value: string,
): { ok: true; text: string } | { ok: false; message: string } {
  const result = MessageTextSchema.safeParse(value);
  if (result.success) return { ok: true, text: result.data };
  const tooLong = result.error.issues.some((issue) => issue.code === "too_big");
  return {
    ok: false,
    message: tooLong ? MESSAGES_TEXTS.textTooLong : MESSAGES_TEXTS.textRequired,
  };
}

const ACK_ERROR_MESSAGES: Record<MessageError, string> = {
  invalid_payload: "Проверьте текст сообщения и ветку",
  not_found: "Переписка недоступна",
  read_only: "Писать в эту переписку сейчас нельзя",
  unavailable: "Сервер временно недоступен, попробуйте ещё раз",
};

export function messageSendErrorMessage(error: unknown): string {
  if (typeof error === "string" && Object.hasOwn(ACK_ERROR_MESSAGES, error)) {
    return ACK_ERROR_MESSAGES[error as MessageError];
  }
  if (error instanceof ApiError) {
    if (error.status === 401) return "Сессия истекла, войдите заново";
    if (error.status === 403) return "Недостаточно прав для отправки";
    if (error.status === 404) return "Канал недоступен";
    if (error.status === 400) return "Проверьте текст сообщения";
  }
  return "Нет связи, попробуйте ещё раз";
}

export function channelMessagesErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "Сессия истекла, войдите заново";
    if (error.status === 403) return "Недостаточно прав для просмотра канала";
    if (error.status === 404) return "Канал недоступен";
    if (error.status === 400) return "Некорректный запрос";
  }
  return "Нет сети, попробуйте позже";
}
