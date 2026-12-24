import { describe, expect, it } from "vitest";

import { normalizeGithubInstallationId } from "./installation-id";

describe("normalizeGithubInstallationId", () => {
  it("обрезает пробелы и принимает числовой id из контракта", () => {
    expect(normalizeGithubInstallationId(" 123456789 ")).toBe("123456789");
  });

  it("отклоняет пустое значение, буквы и путь", () => {
    expect(normalizeGithubInstallationId(undefined)).toBeUndefined();
    expect(normalizeGithubInstallationId("")).toBeUndefined();
    expect(normalizeGithubInstallationId("   ")).toBeUndefined();
    expect(normalizeGithubInstallationId("12/../repos")).toBeUndefined();
    expect(normalizeGithubInstallationId("0")).toBeUndefined();
    expect(normalizeGithubInstallationId("-5")).toBeUndefined();
  });
});
