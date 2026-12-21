import { ROUTES } from "@/shared/config";

export const GITHUB_SETUP_TEXTS = {
  title: "Подключение GitHub",
  description:
    "GitHub App установлен. Выберите проект, в котором нужно подключить репозиторий — настройки откроются на вкладке GitHub.",
  missingInstallation:
    "В ссылке GitHub нет ID установки. Откройте настройки GitHub проекта и укажите ID установки вручную.",
  installationId: (id: string) => `ID установки: ${id}`,
  workspacesLoading: "Загружаем пространства…",
  workspacesError: "Не удалось загрузить пространства",
  workspacesEmpty: "У вас пока нет пространств.",
  projectsLoading: "Загружаем проекты…",
  projectsError: "Не удалось загрузить проекты",
  projectsEmpty: "В этом пространстве пока нет проектов.",
  projectsNoAdmin:
    "Нет проектов, в которых вы можете настроить GitHub-интеграцию.",
  retry: "Повторить",
  createWorkspace: "Создать пространство",
  overview: "К списку пространств",
} as const;

export function githubSetupProjectHref(
  workspaceId: string,
  projectId: string,
  installationId: string | undefined,
): string {
  const params = new URLSearchParams({ tab: "github" });
  if (installationId) params.set("installationId", installationId);
  return `${ROUTES.workspaceProject(workspaceId, projectId)}?${params.toString()}`;
}
