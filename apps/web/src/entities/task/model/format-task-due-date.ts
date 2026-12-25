import { format } from "date-fns";
import { ru } from "date-fns/locale";

const EMPTY_DUE_DATE_LABEL = "—";
const DUE_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatTaskDueDate(dueDate: string | null | undefined): string {
  if (dueDate === null || dueDate === undefined || dueDate === "") {
    return EMPTY_DUE_DATE_LABEL;
  }

  const match = DUE_DATE_PATTERN.exec(dueDate);

  if (match === null) {
    return dueDate;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return dueDate;
  }

  return format(date, "d MMM", { locale: ru });
}
