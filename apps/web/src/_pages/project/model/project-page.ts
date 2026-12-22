import { ApiError } from "@/shared/api";

export const PROJECT_PAGE_TEXTS = {
  title: "Проект",
  opening: "Открываем проект…",
} as const;

export function projectLoadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return "Проект не найден или недоступен";
    if (error.status === 403) return "Недостаточно прав для просмотра проекта";
    if (error.status === 401) return "Сессия истекла, войдите заново";
    if (error.status === 400) return "Некорректный адрес проекта";
  }
  return "Не удалось загрузить проект. Проверьте соединение и попробуйте ещё раз";
}
