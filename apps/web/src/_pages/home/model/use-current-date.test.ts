import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useCurrentDate } from "./use-current-date";

afterEach(() => vi.useRealTimers());

describe("useCurrentDate", () => {
  it("updates at consecutive local midnights and cancels its timeout on unmount", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 23, 59, 59));
    const { result, unmount } = renderHook(useCurrentDate);
    expect(result.current).toContain("26 декабря");

    act(() => vi.advanceTimersByTime(999));
    expect(result.current).toContain("26 декабря");
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toContain("27 декабря");

    const nextMidnight = new Date(2026, 11, 28).getTime();
    act(() => vi.advanceTimersByTime(nextMidnight - Date.now()));
    expect(result.current).toContain("28 декабря");
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resynchronizes after a wall-clock jump while the page stays visible", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12));
    const { result } = renderHook(useCurrentDate);
    expect(result.current).toContain("26 декабря");
    vi.setSystemTime(new Date(2026, 11, 27, 21));
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current).toContain("27 декабря");
  });

  it("does not render again when the formatted date is unchanged", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12));
    const renderDate = vi.fn(useCurrentDate);
    renderHook(renderDate);
    act(() => vi.advanceTimersByTime(60_000));
    expect(renderDate).toHaveBeenCalledTimes(1);
  });
});
