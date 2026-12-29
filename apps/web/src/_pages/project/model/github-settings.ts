import {
  ApiError,
  type GithubAutoTransitions,
  type GithubConnection,
  type GithubViewer,
  type UpdateGithubConnectionRequest,
} from "@/shared/api";
import { API_URL, ROUTES } from "@/shared/config";

import type { SingleSelectOption } from "@/shared/ui/single-select";

export const GITHUB_NO_STATUS_VALUE = "none";

export const GITHUB_SETTINGS_TEXTS = {
  title: "GitHub",
  description:
    "Подключите репозиторий проекта, выберите канал уведомлений и автоматические переходы задач.",
  adminOnly:
    "Настраивать GitHub-интеграцию может только администратор проекта.",
  notConfigured:
    "GitHub App пока не настроен на сервере. Обратитесь к администратору пространства.",
  accountTitle: "GitHub-аккаунт",
  accountConnected: (login: string) => `Подключён аккаунт @${login}`,
  accountLinkedWithoutAccess:
    "GitHub-аккаунт привязан, но доступ к GitHub истёк или отозван. Подключите GitHub заново или отвяжите аккаунт.",
  accountMissing:
    "Подключите GitHub-аккаунт, чтобы выбирать репозитории и видеть детали приватных PR.",
  accountUnavailable:
    "Подключение аккаунта станет доступно после настройки GitHub App на сервере.",
  accountLinkLabel: "Подключить GitHub",
  reconnectAccountLabel: "Подключить GitHub заново",
  unlinkAccountLabel: "Отключить GitHub-аккаунт",
  unlinkAccountConfirmTitle: "Отключить GitHub-аккаунт?",
  unlinkAccountConfirmDescription:
    "Личный GitHub-аккаунт будет отвязан от вашего профиля, сохранённые токены GitHub удалятся. Подключение репозитория проекта, вебхуки и уведомления продолжат работать.",
  unlinkAccountPasswordlessWarning:
    "У вашего аккаунта нет пароля: вы входите только через GitHub. Текущая сессия останется, но после выхода задайте пароль через восстановление по email, чтобы снова войти.",
  unlinkAccountConfirmLabel: "Отключить",
  unlinkAccountPendingLabel: "Отключаем…",
  installTitle: "Установите GitHub App",
  installDescription:
    "Установите приложение на нужный аккаунт или организацию, затем вернитесь сюда — установка появится в списке.",
  installAppLabel: "Установить GitHub App",
  connectTitle: "Выберите установку, репозиторий и канал",
  installationLabel: "Установка GitHub",
  installationsLoading: "Загружаем установки GitHub…",
  installationsError: "Не удалось загрузить установки GitHub",
  installationsEmpty:
    "У приложения пока нет установок, доступных вашему GitHub-аккаунту. Установите GitHub App и обновите список.",
  refreshInstallationsLabel: "Обновить список",
  installationsAccountRequired:
    "Подключите GitHub-аккаунт, чтобы увидеть доступные установки приложения.",
  installationRequired: "Выберите установку GitHub",
  repositoriesLoading: "Загружаем репозитории…",
  repositoriesEmpty: "В выбранной установке нет доступных репозиториев.",
  repositoriesError: "Не удалось загрузить репозитории",
  repositoriesTitle: "Репозиторий",
  channelsLoading: "Загружаем каналы…",
  channelsError: "Не удалось загрузить каналы проекта",
  channelsEmpty: "В проекте нет доступных каналов",
  channelLabel: "Канал уведомлений",
  connectLabel: "Подключить репозиторий",
  connectingLabel: "Подключаем…",
  connectionTitle: "Подключённый репозиторий",
  rulesTitle: "События и правила",
  dangerTitle: "Отключение репозитория",
  channelRequired: "Выберите канал уведомлений",
  repositoryRequired: "Выберите репозиторий",
  autoTransitionsTitle: "Автоматические переходы",
  autoTransitionsDescription:
    "PR открыт, переоткрыт, влит или закрыт без merge переводят связанные задачи в выбранные колонки.",
  openedLabel: "PR открыт",
  reopenedLabel: "PR переоткрыт",
  mergedLabel: "PR влит",
  closedLabel: "PR закрыт без merge",
  noStatusLabel: "Не менять",
  saveLabel: "Сохранить",
  savingLabel: "Сохраняем…",
  statusesLoading: "Загружаем колонки задач…",
  disconnectLabel: "Отключить репозиторий",
  disconnectConfirmTitle: "Отключить GitHub-репозиторий?",
  disconnectConfirmDescription:
    "Сохранённые PR, связи с задачами и настройки интеграции проекта будут удалены. Уже отправленные сообщения останутся в истории.",
  disconnectConfirmLabel: "Отключить",
  cancelLabel: "Отмена",
  statusesError: "Не удалось загрузить колонки задач",
  settingsLoading: "Загружаем настройки GitHub…",
  settingsError: "Не удалось загрузить настройки GitHub",
  retryLabel: "Повторить",
  privateRepository: "приватный",
  publicRepository: "публичный",
  openRepository: (fullName: string) =>
    `Открыть репозиторий ${fullName} на GitHub`,
} as const;

const GITHUB_RESULT_MESSAGES: Record<string, string> = {
  connected: "GitHub-аккаунт подключён.",
  access_denied: "Подключение GitHub отменено: доступ не предоставлен.",
  oauth_failed: "Не удалось подключить GitHub-аккаунт. Попробуйте ещё раз.",
  account_linked_elsewhere:
    "Этот GitHub-аккаунт уже привязан к другому пользователю. Отвяжите его в том аккаунте или подключите другой GitHub.",
  another_account_linked:
    "К вашему профилю уже привязан другой GitHub-аккаунт. Сначала отвяжите его, затем подключите новый.",
};

export function githubAccountResultMessage(
  result: string | undefined,
): string | null {
  if (!result || !Object.hasOwn(GITHUB_RESULT_MESSAGES, result)) return null;
  return GITHUB_RESULT_MESSAGES[result] ?? null;
}

export function githubAccountResultIsSuccess(
  result: string | undefined,
): boolean {
  return result === "connected";
}

export function githubAccountReturnToPath(
  workspaceId: string,
  projectId: string,
  installationId?: string,
): string {
  const path = ROUTES.workspaceProjectGithub(workspaceId, projectId);
  if (!installationId) return path;
  const params = new URLSearchParams({ installationId });
  return `${path}?${params.toString()}`;
}

export function buildGithubAccountLinkUrl(returnTo: string): string {
  const url = new URL(`${API_URL}/api/auth/github/link`);
  url.searchParams.set("returnTo", returnTo);
  return url.toString();
}

/** Убирает устаревший результат OAuth из адреса настроек после отвязки. */
export function githubSettingsUrlWithoutResult(
  pathname: string,
  search: string,
  hash = "",
): string {
  const params = new URLSearchParams(search);
  params.delete("github");
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${hash}`;
}

const GITHUB_SETTINGS_PATH =
  /^\/api\/workspaces\/[^/]+\/projects\/[^/]+\/github$/;

export function isGithubSettingsQueryKey(
  queryKey: ReadonlyArray<unknown>,
): boolean {
  return (
    queryKey.length === 1 &&
    typeof queryKey[0] === "string" &&
    GITHUB_SETTINGS_PATH.test(queryKey[0])
  );
}

function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const body = error.body;
  if (typeof body !== "object" || body === null || !("errorCode" in body)) {
    return undefined;
  }
  return typeof body.errorCode === "string" ? body.errorCode : undefined;
}

export function resolveActiveInstallationId(options: {
  hasGithubAccount: boolean;
  selectedInstallationId: string | null;
  installations: ReadonlyArray<{ id: string }>;
  installationsLoaded: boolean;
}): string | null {
  const {
    hasGithubAccount,
    selectedInstallationId,
    installations,
    installationsLoaded,
  } = options;
  if (!hasGithubAccount) return null;
  if (
    selectedInstallationId !== null &&
    installations.some(
      (installation) => installation.id === selectedInstallationId,
    )
  ) {
    return selectedInstallationId;
  }
  if (installationsLoaded) return installations[0]?.id ?? null;
  return selectedInstallationId;
}

export function isGithubAuthorizationRequiredError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    errorCodeOf(error) === "github_authorization_required"
  );
}

export function isGithubConnectionConflictError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    errorCodeOf(error) === "github_connection_conflict"
  );
}

export function isGithubConnectionNotFoundError(error: unknown): boolean {
  return (
    error instanceof ApiError && errorCodeOf(error) === "github_not_connected"
  );
}

/**
 * Настройки подключения устарели: соединение изменено (409) или уже
 * отключено (404) в другой вкладке — их нужно перечитать.
 */
export function isGithubSettingsOutdatedError(error: unknown): boolean {
  return (
    isGithubConnectionConflictError(error) ||
    isGithubConnectionNotFoundError(error)
  );
}

export function githubSettingsErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Нет сети, попробуйте позже";

  const code = errorCodeOf(error);
  switch (code) {
    case "github_not_configured":
      return "GitHub App не настроен на сервере";
    case "github_authorization_required":
      return "Подключите GitHub-аккаунт и повторите действие";
    case "github_repository_access_denied":
      return "У вашего GitHub-аккаунта нет доступа к этому репозиторию";
    case "github_installation_access_denied":
      return "GitHub отказал в доступе к выбранной установке. Выберите другую установку или проверьте доступ приложения в GitHub";
    case "github_installation_not_found":
      return "Установка GitHub не найдена или недоступна";
    case "github_repository_not_found":
      return "Репозиторий не найден в этой установке";
    case "github_repository_taken":
      return "Этот репозиторий уже подключён к другому проекту";
    case "github_already_connected":
      return "У проекта уже есть подключённый репозиторий";
    case "github_connection_conflict":
      return "Подключение уже изменилось, загружены актуальные настройки. Проверьте их и повторите действие";
    case "github_not_connected":
      return "Репозиторий уже отключён";
    case "github_unavailable":
      return "GitHub временно недоступен, попробуйте позже";
    default:
      break;
  }

  if (error.status === 401) return "Сессия истекла, войдите заново";
  if (error.status === 403) return "Недостаточно прав для этого действия";
  if (error.status === 404) return "Проект не найден";
  if (error.status === 400) return "Проверьте введённые данные";
  if (error.status === 409)
    return "Настройки уже изменились, обновите страницу";
  if (error.status === 503)
    return "Сервис временно недоступен, попробуйте позже";
  return "Не удалось выполнить действие, попробуйте позже";
}

export function githubResultVariant(
  result: string | undefined,
): "success" | "destructive" | null {
  if (!githubAccountResultMessage(result)) return null;
  return githubAccountResultIsSuccess(result) ? "success" : "destructive";
}

/**
 * Показывает результат OAuth только как сообщение о прошлом переходе:
 * успех не подтверждает текущую привязку, если GitHub-аккаунт не подключён.
 */
export function githubAccountResultForViewer(
  result: string | undefined,
  viewer: GithubViewer,
): { text: string; variant: "success" | "destructive" } | null {
  const text = githubAccountResultMessage(result);
  const variant = githubResultVariant(result);
  if (!text || !variant) return null;
  if (githubAccountResultIsSuccess(result) && viewer.githubLogin === null) {
    return null;
  }
  return { text, variant };
}

export type GithubConnectionDraft = {
  channelId: string;
  autoTransitions: GithubAutoTransitions;
};

/**
 * PATCH только изменённых полей: неизменённые настройки другого
 * администратора не перезаписываются устаревшим снимком формы.
 */
export function buildGithubConnectionUpdate(
  connection: GithubConnection,
  draft: GithubConnectionDraft,
): UpdateGithubConnectionRequest | null {
  const update: UpdateGithubConnectionRequest = {
    expectedConnectionId: connection.id,
    expectedVersion: connection.version,
  };
  if (draft.channelId !== connection.channelId) {
    update.channelId = draft.channelId;
  }
  const autoTransitions: NonNullable<
    UpdateGithubConnectionRequest["autoTransitions"]
  > = {};
  for (const key of [
    "openedStatusId",
    "reopenedStatusId",
    "mergedStatusId",
    "closedStatusId",
  ] as const) {
    if (draft.autoTransitions[key] !== connection.autoTransitions[key]) {
      autoTransitions[key] = draft.autoTransitions[key];
    }
  }
  if (Object.values(autoTransitions).some((value) => value !== undefined)) {
    update.autoTransitions = autoTransitions;
  }
  return update.channelId === undefined && update.autoTransitions === undefined
    ? null
    : update;
}

export function statusSelectOptions(
  statuses: ReadonlyArray<{ id: string; name: string }>,
): SingleSelectOption[] {
  return [
    {
      value: GITHUB_NO_STATUS_VALUE,
      label: GITHUB_SETTINGS_TEXTS.noStatusLabel,
    },
    ...statuses.map((status) => ({ value: status.id, label: status.name })),
  ];
}

export function toStatusSelectValue(statusId: string | null): string {
  return statusId ?? GITHUB_NO_STATUS_VALUE;
}

export function fromStatusSelectValue(value: string): string | null {
  return value === GITHUB_NO_STATUS_VALUE ? null : value;
}
