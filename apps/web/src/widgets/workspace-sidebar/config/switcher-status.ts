// Статус списка пространств в переключателе сайдбара: UI выбирает подсказку
// («Загружаем…», «Не удалось загрузить», «Пока нет пространств») по одному
// значению вместо набора условных проверок в разметке.

type WorkspaceSwitcherStatus = "loading" | "error" | "empty" | "ready";

/**
 * Порядок проверок важен:
 * - loading важнее error — пока данные грузятся, ошибку не показываем;
 * - empty означает успешную загрузку, но пустой список пространств.
 */
function workspaceSwitcherStatus(options: {
  isLoading: boolean;
  isError: boolean;
  workspacesLength: number;
}): WorkspaceSwitcherStatus {
  if (options.isLoading) return "loading";
  if (options.isError) return "error";
  if (options.workspacesLength === 0) return "empty";
  return "ready";
}

export { workspaceSwitcherStatus };
