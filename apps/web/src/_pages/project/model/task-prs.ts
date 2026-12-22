import { ApiError } from "@/shared/api";
import type { GithubPullRequest } from "@/shared/api";
import {
  GithubTaskPullRequestsControllerLinkBody,
  githubTaskPullRequestsControllerLinkBodyUrlMax,
} from "@/shared/api/generated/model/githubTaskPullRequestsControllerLinkBody.zod";

export const TASK_PRS_TEXTS = {
  title: "Pull requests",
  loading: "Загружаем PR…",
  loadError: "Не удалось загрузить PR",
  retry: "Повторить",
  notConnected: "GitHub-репозиторий не подключён к проекту.",
  githubNotLinked:
    "Подключите GitHub-аккаунт, чтобы видеть приватные PR и привязывать их.",
  connectGithub: "Подключить GitHub",
  accessDenied:
    "У вашего GitHub-аккаунта нет доступа к приватному репозиторию.",
  empty: "К задаче пока не привязаны PR.",
  linkLabel: "Ссылка на PR",
  linkPlaceholder: "https://github.com/owner/repo/pull/123",
  linkSubmit: "Привязать PR",
  linking: "Привязываем…",
  linkInvalid: "Введите ссылку на PR подключённого репозитория",
  unlink: "Отвязать",
  unlinking: "Отвязываем…",
  linkedToast: "PR привязан",
  unlinkedToast: "PR отвязан",
  draft: "Черновик",
  checksMissing: "Проверок пока нет",
  archivedHint:
    "Задача в архиве: восстановите её, чтобы привязывать и отвязывать PR.",
} as const;

const PR_STATE_LABELS: Record<GithubPullRequest["state"], string> = {
  open: "Открыт",
  merged: "Влит",
  closed: "Закрыт",
};

const PR_STATE_BADGES = {
  open: "secondary",
  merged: "default",
  closed: "destructive",
} as const;

export function pullRequestStateLabel(
  state: GithubPullRequest["state"],
): string {
  return PR_STATE_LABELS[state];
}

export function pullRequestStateBadge(
  state: GithubPullRequest["state"],
): (typeof PR_STATE_BADGES)[GithubPullRequest["state"]] {
  return PR_STATE_BADGES[state];
}

export function pullRequestChecksLabel(
  checks: GithubPullRequest["checks"],
): string {
  if (checks === null) return TASK_PRS_TEXTS.checksMissing;
  switch (checks.state) {
    case "pending":
      return `Проверки идут (${checks.passed}/${checks.total})`;
    case "success":
      return `Проверки пройдены (${checks.passed}/${checks.total})`;
    case "failure":
      return `Проверки не пройдены (${checks.failed}/${checks.total})`;
    case "neutral":
      return `Проверки завершены (${checks.total})`;
  }
}

export function validatePullRequestUrl(
  value: string,
): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = value.trim();
  const result =
    GithubTaskPullRequestsControllerLinkBody.shape.url.safeParse(trimmed);
  if (result.success) return { ok: true, url: result.data };
  if (result.error.issues.some((issue) => issue.code === "too_big")) {
    return {
      ok: false,
      message: `Ссылка на PR слишком длинная (не более ${githubTaskPullRequestsControllerLinkBodyUrlMax} символов)`,
    };
  }
  return { ok: false, message: TASK_PRS_TEXTS.linkInvalid };
}

function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const body = error.body;
  if (typeof body !== "object" || body === null || !("errorCode" in body)) {
    return undefined;
  }
  return typeof body.errorCode === "string" ? body.errorCode : undefined;
}

export function taskPullRequestsErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Нет сети, попробуйте позже";

  switch (errorCodeOf(error)) {
    case "github_authorization_required":
      return "Подключите GitHub-аккаунт и повторите действие";
    case "github_repository_access_denied":
      return "У вашего GitHub-аккаунта нет доступа к этому репозиторию";
    case "github_pull_request_already_linked":
      return "Этот PR уже привязан к задаче";
    case "github_pull_request_url_invalid":
      return TASK_PRS_TEXTS.linkInvalid;
    case "github_pull_request_not_found":
      return "PR не найден в подключённом репозитории";
    case "task_archived":
      return "Задача в архиве: восстановите её, чтобы менять PR";
    case "github_not_connected":
      return TASK_PRS_TEXTS.notConnected;
    case "github_not_configured":
      return "GitHub App не настроен на сервере";
    case "github_unavailable":
      return "GitHub временно недоступен, попробуйте позже";
    default:
      break;
  }

  if (error.status === 401) return "Сессия истекла, войдите заново";
  if (error.status === 403) return "Недостаточно прав для этого действия";
  if (error.status === 404) return "Задача или PR не найдены";
  if (error.status === 400) return "Проверьте ссылку на PR";
  if (error.status === 409) return "PR уже привязан или задача изменилась";
  if (error.status === 503)
    return "Сервис временно недоступен, попробуйте позже";
  return "Не удалось выполнить действие, попробуйте позже";
}
