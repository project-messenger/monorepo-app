import { describe, expect, it } from "vitest";

import { formatTaskDueDate } from "./format-task-due-date";

describe("formatTaskDueDate", () => {
  it('возвращает "—" для null, undefined и пустой строки', () => {
    expect(formatTaskDueDate(null)).toBe("—");
    expect(formatTaskDueDate(undefined)).toBe("—");
    expect(formatTaskDueDate("")).toBe("—");
  });

  it('форматирует "2026-11-19" как "19 нояб."', () => {
    expect(formatTaskDueDate("2026-11-19")).toBe("19 нояб.");
  });

  it("не зависит от часового пояса", () => {
    const defaultResult = formatTaskDueDate("2026-11-19");
    const prevTz = process.env.TZ;
    try {
      process.env.TZ = "America/New_York";
      expect(formatTaskDueDate("2026-11-19")).toBe(defaultResult);
      expect(formatTaskDueDate("2026-11-19")).toBe("19 нояб.");
    } finally {
      if (prevTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = prevTz;
      }
    }
  });

  it("возвращает строки не формата YYYY-MM-DD без изменений", () => {
    expect(formatTaskDueDate("завтра")).toBe("завтра");
    expect(formatTaskDueDate("2026-11-19T10:00:00Z")).toBe(
      "2026-11-19T10:00:00Z",
    );
  });

  it('возвращает несуществующую календарную дату "2026-02-30" без изменений', () => {
    expect(formatTaskDueDate("2026-02-30")).toBe("2026-02-30");
  });
});
