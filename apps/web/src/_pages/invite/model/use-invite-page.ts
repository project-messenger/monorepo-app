"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import {
  ApiError,
  getInvitationsControllerFindMineQueryKey,
  getWorkspacesControllerFindMineQueryKey,
  sessionQueryKey,
  useInvitationsControllerAcceptByToken,
  useInvitationsControllerPreview,
  useInvitationsControllerRegisterByToken,
  useSession,
  type InvitationPreview,
  type RegisterByInvitationRequest,
  type User,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

// Тексты для пользователя на странице приглашения. Ответы бэкенда приходят на
// английском (для разработчиков), поэтому пользователю показываем только эти строки.
const ACCEPT_ERROR_GENERIC =
  "Не удалось принять приглашение, попробуйте ещё раз";
const ACCEPT_ERROR_EMAIL_MISMATCH =
  "Приглашение оформлено на другой email. Войдите под аккаунтом, на который оформлено приглашение.";
const REGISTER_ERROR_EMAIL_TAKEN =
  "Аккаунт с таким email уже существует, войдите";
const REGISTER_ERROR_GENERIC =
  "Не удалось зарегистрироваться, попробуйте ещё раз";
const LINK_STALE_TEXT =
  "Ссылка устарела или уже использована. Попросите администратора пространства отправить приглашение заново.";
const LOGIN_NOTICE_EMAIL_NOT_VERIFIED = "Подтвердите email и войдите снова";

type ErrorBody = {
  errorCode?: string;
};

// Код ошибки из тела ответа бэкенда (`errorCode`), если тело — объект.
// Тот же разбор, что в features/auth/model/auth-api-errors.ts: внутренности
// фичи не импортируем, хелпер локальный.
function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (typeof error.body !== "object" || error.body === null) return undefined;

  return (error.body as ErrorBody).errorCode;
}

// Состояния страницы /invite/[token]: то, что показывает UI, выводится из
// preview-запроса, сессии и состояния мутаций.
type InvitePageView =
  | { status: "loading" }
  | { status: "invalid-link" }
  | { status: "error" }
  | { status: "mismatch"; invitedEmail: string; currentEmail: string }
  | {
      status: "accept";
      workspaceName: string;
      workspaceId: string;
      role: InvitationPreview["role"];
      email: string;
      isAccepting: boolean;
      acceptError: string | null;
    }
  | {
      status: "login";
      workspaceName: string;
      email: string;
      notice: string | null;
    }
  | {
      status: "register";
      workspaceName: string;
      workspaceId: string;
      email: string;
      isRegistering: boolean;
      registerError: string | null;
    };

/**
 * Логика страницы приглашения по ссылке из письма (docs/auth-flows.md §1б):
 * preview-запрос показывает контекст, дальше развилка по сессии — принять
 * (вошёл под нужным email), расхождение email, вход или регистрация.
 * UI только рендерит `view` и зовёт колбэки.
 */
export function useInvitePage(token: string) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);

  const previewQuery = useInvitationsControllerPreview(token, {
    query: { retry: false },
  });
  const session = useSession();

  const acceptMutation = useInvitationsControllerAcceptByToken();
  const registerMutation = useInvitationsControllerRegisterByToken();

  // Те же ключи кэша, что сбрасывает refresh на /overview: список пространств
  // и входящих приглашений меняется после принятия или регистрации по приглашению.
  async function invalidateFindMine() {
    await queryClient.invalidateQueries({
      queryKey: getWorkspacesControllerFindMineQueryKey(),
    });
    await queryClient.invalidateQueries({
      queryKey: getInvitationsControllerFindMineQueryKey(),
    });
  }

  function onAccept() {
    setAcceptError(null);
    acceptMutation.mutate(
      { token },
      {
        onSuccess: async (workspace) => {
          await invalidateFindMine();
          router.replace(ROUTES.workspaceMembers(workspace.id));
        },
        onError: (error) => {
          const code = errorCodeOf(error);
          const is404 = error instanceof ApiError && error.status === 404;
          setAcceptError(
            code === "invitation_email_mismatch"
              ? ACCEPT_ERROR_EMAIL_MISMATCH
              : is404
                ? LINK_STALE_TEXT
                : ACCEPT_ERROR_GENERIC,
          );
        },
      },
    );
  }

  // После входа view пересчитается сам: кэш сессии обновлён, preview уже загружен.
  function onLoginAuthenticated(user: User) {
    queryClient.setQueryData(sessionQueryKey, user);
  }

  function onLoginEmailNotVerified() {
    setLoginNotice(LOGIN_NOTICE_EMAIL_NOT_VERIFIED);
  }

  function onRegister(data: RegisterByInvitationRequest) {
    setRegisterError(null);
    registerMutation.mutate(
      { token, data },
      {
        onSuccess: async (user) => {
          queryClient.setQueryData(sessionQueryKey, user);
          await invalidateFindMine();
          const workspaceId = previewQuery.data?.workspaceId;
          if (workspaceId) router.replace(ROUTES.workspaceMembers(workspaceId));
        },
        onError: (error) => {
          const code = errorCodeOf(error);
          const is404 = error instanceof ApiError && error.status === 404;
          setRegisterError(
            code === "email_taken"
              ? REGISTER_ERROR_EMAIL_TAKEN
              : is404
                ? LINK_STALE_TEXT
                : REGISTER_ERROR_GENERIC,
          );
        },
      },
    );
  }

  // Правка поля формы сбрасывает серверную ошибку регистрации.
  function clearRegisterError() {
    setRegisterError(null);
  }

  // Развилка из docs/auth-flows.md §1б. `session.data` — `User | null`
  // (`null` — анонимный пользователь, не ошибка), `undefined` — запрос ещё идёт.
  let view: InvitePageView;
  if (previewQuery.isError) {
    // 404 — Nest-ответ по умолчанию, без errorCode: ссылка недействительна.
    view =
      previewQuery.error instanceof ApiError &&
      previewQuery.error.status === 404
        ? { status: "invalid-link" }
        : { status: "error" };
  } else if (previewQuery.isPending || session.isPending) {
    view = { status: "loading" };
  } else if (session.isError) {
    view = { status: "error" };
  } else {
    const preview = previewQuery.data;
    const user = session.data;
    if (!preview || user === undefined) {
      view = { status: "loading" };
    } else if (
      user &&
      user.email.toLowerCase() === preview.email.toLowerCase()
    ) {
      view = {
        status: "accept",
        workspaceName: preview.workspaceName,
        workspaceId: preview.workspaceId,
        role: preview.role,
        email: preview.email,
        isAccepting: acceptMutation.isPending,
        acceptError,
      };
    } else if (user) {
      view = {
        status: "mismatch",
        invitedEmail: preview.email,
        currentEmail: user.email,
      };
    } else if (preview.hasAccount) {
      view = {
        status: "login",
        workspaceName: preview.workspaceName,
        email: preview.email,
        notice: loginNotice,
      };
    } else {
      view = {
        status: "register",
        workspaceName: preview.workspaceName,
        workspaceId: preview.workspaceId,
        email: preview.email,
        isRegistering: registerMutation.isPending,
        registerError,
      };
    }
  }

  return {
    view,
    onAccept,
    onLoginAuthenticated,
    onLoginEmailNotVerified,
    onRegister,
    clearRegisterError,
  };
}
