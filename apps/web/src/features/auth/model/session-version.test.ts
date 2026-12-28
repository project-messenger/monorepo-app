import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import {
  beginSessionOperation,
  bumpSessionVersion,
  getSessionOperationVersion,
  getSessionOwnerId,
  getSessionVersion,
  sessionNeedsVerification,
  setSessionNeedsVerification,
  setSessionOwnerId,
  supersedePendingSessionClear,
} from "./session-version";

describe("session-version", () => {
  it("возвращает 0 для нового QueryClient", () => {
    const queryClient = new QueryClient();

    expect(getSessionVersion(queryClient)).toBe(0);
  });

  it("увеличивает версию с 1 до 2 и возвращает текущее значение", () => {
    const queryClient = new QueryClient();

    expect(bumpSessionVersion(queryClient)).toBe(1);
    expect(getSessionVersion(queryClient)).toBe(1);
    expect(bumpSessionVersion(queryClient)).toBe(2);
    expect(getSessionVersion(queryClient)).toBe(2);
  });

  it("хранит версии отдельно для каждого QueryClient", () => {
    const firstQueryClient = new QueryClient();
    const secondQueryClient = new QueryClient();

    bumpSessionVersion(firstQueryClient);
    bumpSessionVersion(firstQueryClient);

    expect(getSessionVersion(firstQueryClient)).toBe(2);
    expect(getSessionVersion(secondQueryClient)).toBe(0);
  });

  it("не меняет версию авторизации при отмене конкурирующей операции", () => {
    const queryClient = new QueryClient();
    const authVersion = getSessionVersion(queryClient);

    expect(beginSessionOperation(queryClient, "clear")).toBe(1);
    expect(supersedePendingSessionClear(queryClient)).toBe(2);

    expect(getSessionOperationVersion(queryClient)).toBe(2);
    expect(getSessionVersion(queryClient)).toBe(authVersion);
  });

  it("recovery той же сессии не отменяет подтверждённую запись пользователя", () => {
    const queryClient = new QueryClient();
    const operationVersion = beginSessionOperation(queryClient, "store");

    expect(supersedePendingSessionClear(queryClient)).toBe(operationVersion);
    expect(getSessionOperationVersion(queryClient)).toBe(operationVersion);
  });

  it("recovery не отменяет подтверждённый выход пользователя", () => {
    const queryClient = new QueryClient();
    const logoutVersion = beginSessionOperation(queryClient, "logout");

    expect(supersedePendingSessionClear(queryClient)).toBe(logoutVersion);
    expect(getSessionOperationVersion(queryClient)).toBe(logoutVersion);
    expect(beginSessionOperation(queryClient, "clear")).toBeNull();
    expect(getSessionOperationVersion(queryClient)).toBe(logoutVersion);
  });

  it("хранит владельца кэша и необходимость перепроверки отдельно от auth version", () => {
    const queryClient = new QueryClient();

    expect(getSessionOwnerId(queryClient)).toBeUndefined();
    expect(sessionNeedsVerification(queryClient)).toBe(false);

    setSessionOwnerId(queryClient, "user-1");
    setSessionNeedsVerification(queryClient, true);

    expect(getSessionOwnerId(queryClient)).toBe("user-1");
    expect(sessionNeedsVerification(queryClient)).toBe(true);
    expect(getSessionVersion(queryClient)).toBe(0);
  });
});
