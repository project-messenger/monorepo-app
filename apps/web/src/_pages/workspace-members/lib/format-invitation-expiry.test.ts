import { describe, expect, it } from "vitest";

import { formatInvitationExpiry, pluralDays } from "./format-invitation-expiry";

const now = new Date("2026-11-29T10:00:00.000Z");

describe("pluralDays", () => {
  it.each([
    [1, "день"],
    [2, "дня"],
    [4, "дня"],
    [5, "дней"],
    [11, "дней"],
    [14, "дней"],
    [21, "день"],
    [102, "дня"],
  ])("склоняет %i как «%s»", (days, expected) => {
    expect(pluralDays(days)).toBe(expected);
  });
});

describe("formatInvitationExpiry", () => {
  it("показывает оставшиеся дни", () => {
    expect(formatInvitationExpiry("2026-12-06T10:00:00.000Z", now)).toBe(
      "действует 7 дней",
    );
  });

  it("округляет неполный день вверх", () => {
    expect(formatInvitationExpiry("2026-11-30T06:00:00.000Z", now)).toBe(
      "действует 1 день",
    );
  });

  it("сообщает об истёкшем сроке", () => {
    expect(formatInvitationExpiry("2026-11-29T09:59:00.000Z", now)).toBe(
      "срок истёк",
    );
  });
});
