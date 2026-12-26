import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useCurrentDate } from "./use-current-date";

afterEach(() => vi.useRealTimers());

describe("useCurrentDate", () => {
  it("updates at consecutive local midnights and cancels its timeout on unmount", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 23, 59, 59));
    const { result, unmount } = renderHook(useCurrentDate);
    expect(result.current.getDate()).toBe(26);

    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.getDate()).toBe(27);
    expect(result.current.getHours()).toBe(0);

    const nextMidnight = new Date(2026, 11, 28).getTime();
    act(() => vi.advanceTimersByTime(nextMidnight - Date.now()));
    expect(result.current.getDate()).toBe(28);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
