import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { bumpSessionVersion, getSessionVersion } from "./session-version";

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
});
