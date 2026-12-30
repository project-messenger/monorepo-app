import { describe, expect, it } from "vitest";

import { isSamePath } from "./is-same-path";

describe("isSamePath", () => {
  it.each([
    [null, "/home", false],
    ["/home", "/home", true],
    ["/home/", "/home", true],
    ["/home", "/home/", true],
    ["/home/settings", "/home", false],
    ["/home-other", "/home", false],
    ["/", "/", true],
  ])("matches %s against %s as %s", (pathname, href, expected) => {
    expect(isSamePath(pathname, href)).toBe(expected);
  });
});
