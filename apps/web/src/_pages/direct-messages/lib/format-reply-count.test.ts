import { describe, expect, it } from "vitest";

import { formatReplyCount } from "./format-reply-count";

describe("formatReplyCount", () => {
  it.each([
    [0, "0 ответов"],
    [1, "1 ответ"],
    [2, "2 ответа"],
    [4, "4 ответа"],
    [5, "5 ответов"],
    [11, "11 ответов"],
    [12, "12 ответов"],
    [14, "14 ответов"],
    [21, "21 ответ"],
    [22, "22 ответа"],
    [25, "25 ответов"],
    [101, "101 ответ"],
  ])("форматирует количество ответов: %i", (count, expected) => {
    expect(formatReplyCount(count)).toBe(expected);
  });
});
