import { describe, expect, it } from "vitest";

import {
  DEFAULT_TASK_PRIORITY,
  TASK_PRIORITY_OPTIONS,
  getTaskPriorityLabel,
} from "./task-priority";

describe("task-priority", () => {
  it('DEFAULT_TASK_PRIORITY равен "medium"', () => {
    expect(DEFAULT_TASK_PRIORITY).toBe("medium");
  });

  it("TASK_PRIORITY_OPTIONS содержит значения и лейблы в порядке low, medium, high, urgent", () => {
    expect(
      TASK_PRIORITY_OPTIONS.map((option) => [option.value, option.label]),
    ).toEqual([
      ["low", "Низкий"],
      ["medium", "Средний"],
      ["high", "Высокий"],
      ["urgent", "Срочный"],
    ]);
  });

  it("getTaskPriorityLabel возвращает русский лейбл для каждого значения", () => {
    expect(getTaskPriorityLabel("low")).toBe("Низкий");
    expect(getTaskPriorityLabel("medium")).toBe("Средний");
    expect(getTaskPriorityLabel("high")).toBe("Высокий");
    expect(getTaskPriorityLabel("urgent")).toBe("Срочный");
  });
});
