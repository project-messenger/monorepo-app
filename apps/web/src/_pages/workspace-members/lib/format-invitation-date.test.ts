import { describe, expect, it } from "vitest";

import { formatInvitationDate } from "./format-invitation-date";

describe("formatInvitationDate", () => {
  it("formats an ISO date in Russian with the day, month and year", () => {
    expect(formatInvitationDate("2026-12-02T09:30:00.000Z")).toBe(
      "2 декабря 2026 г.",
    );
  });

  it("returns the raw value when the date cannot be parsed", () => {
    expect(formatInvitationDate("не дата")).toBe("не дата");
  });
});
