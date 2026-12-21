import { describe, expect, it } from "vitest";
import { MESSAGE_TEXT_MAX_LENGTH, type Message } from "@app/shared";

import { ApiError } from "@/shared/api";

import {
  channelMessagesErrorMessage,
  messageAuthorLabel,
  messageSendErrorMessage,
  threadActionLabel,
  validateMessageText,
} from "./messages";

const message = (overrides: Partial<Message> = {}): Message => ({
  id: "m-1",
  conversationId: "6f1c1c3e-0000-4000-8000-000000000001",
  seq: "1",
  changeSeq: "1",
  clientId: "6f1c1c3e-0000-4000-8000-000000000002",
  kind: "user",
  userId: "user-1",
  text: "Привет",
  savedFrom: null,
  parentId: null,
  replyCount: 0,
  lastReplyAt: null,
  replyParticipantIds: [],
  createdAt: "2026-12-22T10:00:00Z",
  ...overrides,
});

describe("validateMessageText", () => {
  it("обрезает пробелы и отклоняет пустое сообщение", () => {
    expect(validateMessageText("  Привет  ")).toEqual({
      ok: true,
      text: "Привет",
    });
    expect(validateMessageText("   ")).toEqual({
      ok: false,
      message: "Введите сообщение",
    });
  });

  it("использует лимит длины из контракта", () => {
    const result = validateMessageText("x".repeat(MESSAGE_TEXT_MAX_LENGTH + 1));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain(String(MESSAGE_TEXT_MAX_LENGTH));
    }
  });
});

describe("messageAuthorLabel", () => {
  it("подписывает автора, себя, интеграцию и систему", () => {
    expect(messageAuthorLabel(message(), "user-1")).toBe("Вы");
    expect(messageAuthorLabel(message(), "user-2")).toBe("Участник");
    expect(
      messageAuthorLabel(
        message({ kind: "integration", userId: null }),
        "user-1",
      ),
    ).toBe("GitHub");
    expect(
      messageAuthorLabel(message({ kind: "system", userId: null }), "user-1"),
    ).toBe("");
  });
});

describe("messageSendErrorMessage", () => {
  it("переводит коды ack и HTTP-ошибки", () => {
    expect(messageSendErrorMessage("read_only")).toBe(
      "Писать в эту переписку сейчас нельзя",
    );
    expect(messageSendErrorMessage("not_found")).toBe("Переписка недоступна");
    expect(messageSendErrorMessage("invalid_payload")).toBe(
      "Проверьте текст сообщения и ветку",
    );
    expect(messageSendErrorMessage("unavailable")).toBe(
      "Сервер временно недоступен, попробуйте ещё раз",
    );
    expect(messageSendErrorMessage(new ApiError(401, {}))).toBe(
      "Сессия истекла, войдите заново",
    );
    expect(messageSendErrorMessage(new Error("timeout"))).toBe(
      "Нет связи, попробуйте ещё раз",
    );
  });

  it("подписывает кнопку ветки с фрагментом сообщения", () => {
    expect(threadActionLabel("Ответить", "Короткий текст")).toBe(
      "Ответить: Короткий текст",
    );
    const long = "я".repeat(100);
    expect(threadActionLabel("Ветка (2)", long)).toBe(
      `Ветка (2): ${"я".repeat(59)}…`,
    );
  });

  it("переводит ошибки загрузки канала", () => {
    expect(channelMessagesErrorMessage(new ApiError(404, {}))).toBe(
      "Канал недоступен",
    );
    expect(channelMessagesErrorMessage(new Error("offline"))).toBe(
      "Нет сети, попробуйте позже",
    );
  });
});
