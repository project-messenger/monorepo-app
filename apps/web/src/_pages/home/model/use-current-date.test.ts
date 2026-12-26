import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useCurrentDate } from "./use-current-date";

afterEach(() => vi.useRealTimers());

describe("useCurrentDate", () => {
  it("updates at consecutive local midnights and cancels its timeout on unmount", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 23, 59, 59));
    const { result, unmount } = renderHook(useCurrentDate);
    expect(result.current.date).toContain("26 декабря");

    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.date).toContain("27 декабря");

    const nextMidnight = new Date(2026, 11, 28).getTime();
    act(() => vi.advanceTimersByTime(nextMidnight - Date.now()));
    expect(result.current.date).toContain("28 декабря");
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [6, "Доброй ночи", "Доброе утро"],
    [11, "Доброе утро", "Добрый день"],
    [19, "Добрый день", "Добрый вечер"],
    [23, "Добрый вечер", "Доброй ночи"],
  ] as const)("changes greeting exactly at %i:00", (hour, before, after) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, hour - 1, 59, 59));
    const { result } = renderHook(useCurrentDate);
    expect(result.current.greeting).toBe(before);
    act(() => vi.advanceTimersByTime(999));
    expect(result.current.greeting).toBe(before);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.greeting).toBe(after);
  });

  it("resynchronizes after a wall-clock jump while the page stays visible", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12));
    const { result } = renderHook(useCurrentDate);
    expect(result.current.greeting).toBe("Добрый день");
    vi.setSystemTime(new Date(2026, 11, 27, 21));
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current.date).toContain("27 декабря");
    expect(result.current.greeting).toBe("Добрый вечер");
  });

  it("preserves the snapshot when displayed date and greeting are unchanged", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12));
    const { result } = renderHook(useCurrentDate);
    const initial = result.current;
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current).toBe(initial);
  });
});
