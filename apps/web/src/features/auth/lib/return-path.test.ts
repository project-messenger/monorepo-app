import { describe, expect, it } from "vitest";

import { loginHrefWithReturnTo, safeRelativePath } from "./return-path";

describe("safeRelativePath", () => {
  it.each(["/", "/overview", "/chats/42?tab=files#top"])(
    "пропускает внутренний путь %s",
    (path) => {
      expect(safeRelativePath(path)).toBe(path);
    },
  );

  it.each([
    null,
    undefined,
    "",
    "chats",
    "https://evil.com",
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "/\r\n/evil.com",
    "/.//evil.com",
  ])("отклоняет небезопасное значение %s", (value) => {
    expect(safeRelativePath(value)).toBeNull();
  });

  it("не пускает на страницы входа и регистрации после входа", () => {
    expect(safeRelativePath("/login")).toBeNull();
    expect(safeRelativePath("/login?returnTo=/overview")).toBeNull();
    expect(safeRelativePath("/register")).toBeNull();
  });

  it.each(["/login/", "/register/"])(
    "отклоняет страницу входа с завершающим слэшем %s",
    (path) => {
      expect(safeRelativePath(path)).toBeNull();
    },
  );
});

describe("loginHrefWithReturnTo", () => {
  it("кладёт путь в returnTo", () => {
    expect(loginHrefWithReturnTo("/overview")).toBe(
      "/login?returnTo=%2Foverview",
    );
  });

  it("кодирует слэши пути", () => {
    expect(loginHrefWithReturnTo("/abc123/members")).toBe(
      "/login?returnTo=%2Fabc123%2Fmembers",
    );
  });

  it("кодирует путь с query", () => {
    const path = "/abc123/projects/1?tab=board";
    expect(loginHrefWithReturnTo(path)).toBe(
      "/login?returnTo=" + encodeURIComponent(path),
    );
  });
});
