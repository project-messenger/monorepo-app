import { describe, expect, it } from "vitest";

import { getInitials } from "./get-initials";

describe("getInitials", () => {
  it.each([
    ["Максим Волков", "МВ"],
    ["максим волков", "МВ"],
    ["Максим", "М"],
    ["  Максим   Волков  ", "МВ"],
    ["Иван Иванович Иванов", "ИИ"],
    ["", ""],
    ["   ", ""],
  ])("формирует инициалы из имени «%s»", (name, expected) => {
    expect(getInitials(name)).toBe(expected);
  });
});
