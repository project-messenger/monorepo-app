import { ROUTES } from "@/shared/config";

/**
 * Куда ведём после входа. Единое правило для логина и auth guard: первое
 * пространство → страница участников, списка нет → главная страница
 * (`/overview`), откуда можно создать пространство.
 */
export function getAuthDestination(
  workspaces: readonly { id: string }[],
): string {
  const firstWorkspace = workspaces[0];
  return firstWorkspace
    ? ROUTES.workspaceMembers(firstWorkspace.id)
    : ROUTES.OVERVIEW;
}
