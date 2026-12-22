import { ApiError } from "@/shared/api";

export const TASK_BOARD_TEXTS = {
  loading: "Загружаем доску задач…",
  loadError: "Не удалось загрузить доску задач",
  retry: "Повторить",
  empty: "На доске пока нет колонок",
  noTasks: "В колонке пока нет задач",
  taskOpenLabel: (key: string, title: string) => `${key}: ${title}`,
  cardTitle: "Карточка задачи",
  closeTask: "Закрыть карточку",
  taskLoading: "Загружаем задачу…",
  taskLoadError: "Не удалось загрузить задачу",
  taskDescriptionMissing: "Описание не заполнено",
  taskArchived: "Задача в архиве",
  taskBlocked: (reason: string) => `Заблокировано: ${reason}`,
  checklistTitle: "Чеклист",
  boardHeading: "Доска задач",
  boardDescription: "Откройте задачу, чтобы увидеть её детали и связанные PR.",
  duePrefix: (dueDate: string) => ` · до ${dueDate}`,
  metaSeparator: " · ",
  assigneePrefix: "Исполнитель: ",
  assigneeMissing: "не назначен",
  priorityPrefix: "Приоритет: ",
  dueLabel: "Срок: ",
} as const;

const PRIORITY_LABELS = {
  low: "Низкий",
  medium: "Средний",
  high: "Высокий",
  urgent: "Срочный",
} as const;

export function taskPriorityLabel(
  priority: keyof typeof PRIORITY_LABELS,
): string {
  return PRIORITY_LABELS[priority];
}

export function taskPriorityTone(
  priority: keyof typeof PRIORITY_LABELS,
): "normal" | "high" {
  return priority === "high" || priority === "urgent" ? "high" : "normal";
}

export function taskMetaLabel(
  assigneeName: string | undefined,
  priority: keyof typeof PRIORITY_LABELS,
  dueDate: string | null,
): string {
  const parts = [
    `${TASK_BOARD_TEXTS.assigneePrefix}${assigneeName ?? TASK_BOARD_TEXTS.assigneeMissing}`,
    `${TASK_BOARD_TEXTS.priorityPrefix}${taskPriorityLabel(priority)}`,
  ];
  if (dueDate !== null) {
    parts.push(`${TASK_BOARD_TEXTS.dueLabel}${dueDate}`);
  }
  return parts.join(TASK_BOARD_TEXTS.metaSeparator);
}

function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const body = error.body;
  if (typeof body !== "object" || body === null || !("errorCode" in body)) {
    return undefined;
  }
  return typeof body.errorCode === "string" ? body.errorCode : undefined;
}

export function taskBoardErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "Нет сети, попробуйте позже";
  }
  if (errorCodeOf(error) === "task_archived") {
    return "Задача в архиве";
  }
  if (error.status === 401) return "Сессия истекла, войдите заново";
  if (error.status === 403) return "Недостаточно прав для просмотра задач";
  if (error.status === 404) return "Проект или задача не найдены";
  if (error.status === 400) return "Некорректный запрос";
  if (error.status === 503) return "Сервис временно недоступен";
  return "Не удалось загрузить данные, попробуйте ещё раз";
}
