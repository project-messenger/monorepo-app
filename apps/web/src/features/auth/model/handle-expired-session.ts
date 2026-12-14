import type { QueryClient } from "@tanstack/react-query";
import type { useRouter } from "next/navigation";

import { sessionQueryKey } from "@/shared/api";
import { ROUTES } from "@/shared/config";

type SessionRouter = Pick<ReturnType<typeof useRouter>, "replace">;

/**
 * Истёкшая сессия: чистим приватный кэш, сбрасываем сессию и уводим на
 * страницу входа. redirectTo по умолчанию — страница входа; другие вызывающие
 * (например, выход обратно на страницу приглашения) передают свой адрес.
 */
export async function handleExpiredSession(
  queryClient: QueryClient,
  router: SessionRouter,
  redirectTo: string = ROUTES.LOGIN,
): Promise<void> {
  // Отменяем уже запущенный запрос /api/auth/me: его поздний ответ 200 не должен
  // перезаписать null, записанный здесь, и воскресить истёкшую сессию.
  await queryClient.cancelQueries({ queryKey: sessionQueryKey });
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== sessionQueryKey[0],
  });
  queryClient.setQueryData(sessionQueryKey, null);
  router.replace(redirectTo);
}
