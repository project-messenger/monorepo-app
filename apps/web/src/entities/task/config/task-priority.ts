import type { TaskPriority } from "@/shared/api";

export const DEFAULT_TASK_PRIORITY: TaskPriority = "medium";

export const TASK_PRIORITY_OPTIONS: ReadonlyArray<{
  value: TaskPriority;
  label: string;
}> = [
  { value: "low", label: "Низкий" },
  { value: "medium", label: "Средний" },
  { value: "high", label: "Высокий" },
  { value: "urgent", label: "Срочный" },
];

export function getTaskPriorityLabel(priority: TaskPriority): string {
  return (
    TASK_PRIORITY_OPTIONS.find((option) => option.value === priority)?.label ??
    priority
  );
}
