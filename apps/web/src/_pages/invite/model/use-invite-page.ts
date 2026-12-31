"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import {
  ApiError,
  getInvitationsControllerFindMineQueryKey,
  getWorkspacesControllerFindMineQueryKey,
  getWorkspacesControllerFindMineQueryOptions,
  useInvitationsControllerAcceptByToken,
  useInvitationsControllerPreview,
  useInvitationsControllerRegisterByToken,
  useSession,
  type InvitationPreview,
  type RegisterByInvitationRequest,
  type User,
} from "@/shared/api";

import {
  rateLimitedErrorMessage,
  storeSessionUser,
  useLogout,
} from "@/features/auth";

import { ROUTES } from "@/shared/config";

// Тексты для пользователя на странице приглашения. Ответы бэкенда приходят на
// английском (для разработчиков), поэтому пользователю показываем только эти строки.
const ACCEPT_ERROR_GENERIC =
  "Не удалось принять приглашение, попробуйте ещё раз";
const ACCEPT_ERROR_EMAIL_MISMATCH =
  "Приглашение оформлено на другой email. Войдите под аккаунтом, на который оформлено приглашение.";
const REGISTER_ERROR_EMAIL_TAKEN =
  "Аккаунт с таким email уже существует, войдите";
// 5xx при регистрации оставляет результат неопределённым: не утверждаем,
// что аккаунт точно создан.
const REGISTER_ERROR_UNCERTAIN =
  "Не удалось завершить регистрацию: возможно, аккаунт уже создан. Войдите под этим email или попробуйте зарегистрироваться ещё раз.";
const REGISTER_ERROR_GENERIC =
  "Не удалось зарегистрироваться, попробуйте ещё раз";
const LINK_STALE_TEXT =
  "Ссылка устарела или уже использована. Попросите администратора пространства отправить приглашение заново.";
const LOGIN_NOTICE_EMAIL_NOT_VERIFIED = "Подтвердите email и войдите снова";
const LOGOUT_ERROR_GENERIC = "Не удалось выйти, попробуйте ещё раз";

type ErrorBody = {
  errorCode?: string;
};

// Контекст пространства, сохранённый при неопределённом 5xx регистрации:
// preview-запрос после этого мог ответить 404, данные нужны для входа и перехода.
type RegisterRecovery = {
  workspaceName: string;
  workspaceId: string;
  email: string;
};

// Код ошибки из тела ответа бэкенда (`errorCode`), если тело — объект.
// Тот же разбор, что в features/auth/model/errors/auth-api-errors.ts: внутренности
// фичи не импортируем, хелпер локальный.
function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (typeof error.body !== "object" || error.body === null) return undefined;

  return (error.body as ErrorBody).errorCode;
}

// Приоритет: несовпадение email важнее устаревшей ссылки, иначе — общий текст.
function acceptErrorMessage(code: string | undefined, is404: boolean): string {
  if (code === "invitation_email_mismatch") return ACCEPT_ERROR_EMAIL_MISMATCH;
  if (is404) return LINK_STALE_TEXT;
  return ACCEPT_ERROR_GENERIC;
}

// Состояния страницы /invite/[token]: то, что показывает UI, выводится из
// preview-запроса, сессии и состояния мутаций.
// Те же ключи кэша, что сбрасывает refresh на /overview: список пространств
// и входящих приглашений меняется после принятия или регистрации по приглашению.
async function invalidateFindMine(queryClient: QueryClient) {
  await queryClient.invalidateQueries({
    queryKey: getWorkspacesControllerFindMineQueryKey(),
  });
  await queryClient.invalidateQueries({
    queryKey: getInvitationsControllerFindMineQueryKey(),
  });
}

// 5xx мог прийти до commit — членство не создано, а приглашение действует;
// совпадение email не гарантирует членство. При ошибке запроса неизвестно,
// есть ли членство, поэтому возвращаем null, а не false.
async function isWorkspaceMember(
  queryClient: QueryClient,
  workspaceId: string,
): Promise<boolean | null> {
  try {
    const workspaces = await queryClient.fetchQuery(
      getWorkspacesControllerFindMineQueryOptions(),
    );
    return workspaces.some((workspace) => workspace.id === workspaceId);
  } catch {
    return null;
  }
}

type InvitePageView =
  | { status: "loading" }
  | { status: "recovery-error" }
  | { status: "invalid-link" }
  | { status: "error" }
  | {
      status: "mismatch";
      invitedEmail: string;
      currentEmail: string;
      isLoggingOut: boolean;
      logoutError: string | null;
    }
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
      canRetryRegistration: boolean;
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
  const { replace } = useRouter();
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  // Ошибка регистрации форсит view входа, даже если preview.hasAccount=false.
  const [showLoginForm, setShowLoginForm] = useState(false);
  const [recovery, setRecovery] = useState<RegisterRecovery | null>(null);
  const [recoveryError, setRecoveryError] = useState(false);
  // email приглашённого храним отдельно от recovery, чтобы экран несовпадения
  // пережил сброс recovery и preview 404.
  const [invitedEmail, setInvitedEmail] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const previewQuery = useInvitationsControllerPreview(token, {
    // Предпросмотр доступен без сессии: вход/выход не должен удалять query и
    // повторно запрашивать токен, который после регистрации уже может быть 404.
    query: { retry: false, meta: { visibility: "public" } },
  });
  const session = useSession();
  const isSessionReady = !session.isPending && !session.isError;
  const currentUser = isSessionReady ? session.data : undefined;

  const acceptMutation = useInvitationsControllerAcceptByToken();
  const registerMutation = useInvitationsControllerRegisterByToken();
  const logout = useLogout({ redirectTo: ROUTES.invite(token) });

  const recoveryCheckRef = useRef<string | null>(null);

  const clearRecovery = useCallback(() => {
    recoveryCheckRef.current = null;
    setRecoveryError(false);
    setRecovery(null);
  }, []);

  // 5xx мог прийти до commit: email совпал, но членства могло не быть.
  // Единая проверка для формы входа и сессии из другой вкладки; ключ в ref
  // не даёт запустить её дважды. При ошибке запроса recovery сохраняем.
  // onLoginAuthenticated не зовёт проверку напрямую — только эффект ниже,
  // поэтому вход и обновление сессии в другой вкладке идут одним путём.
  const completeRecovery = useCallback(
    async (target: RegisterRecovery, user: User) => {
      const checkKey = `${target.workspaceId}:${user.id}`;
      if (recoveryCheckRef.current === checkKey) return;
      recoveryCheckRef.current = checkKey;

      const isMember = await isWorkspaceMember(queryClient, target.workspaceId);
      if (recoveryCheckRef.current !== checkKey) return;

      if (isMember === null) {
        recoveryCheckRef.current = null;
        setRecoveryError(true);
        return;
      }

      if (!isMember) {
        clearRecovery();
        return;
      }

      // Членство уже создано (в т.ч. при 500 после создания), preview мог стать
      // 404 — идём сразу в пространство.
      await invalidateFindMine(queryClient);
      replace(ROUTES.workspaceMembers(target.workspaceId));
    },
    [clearRecovery, queryClient, replace],
  );

  // Сессия могла обновиться в другой вкладке: подходящий currentUser запускает
  // ту же проверку членства, не дожидаясь onLoginAuthenticated.
  useEffect(() => {
    if (recovery === null || currentUser == null) return;
    if (currentUser.email.toLowerCase() !== recovery.email.toLowerCase()) {
      return;
    }
    queueMicrotask(() => {
      void completeRecovery(recovery, currentUser);
    });
  }, [recovery, currentUser, completeRecovery]);

  function onAccept() {
    setAcceptError(null);
    acceptMutation.mutate(
      { token },
      {
        onSuccess: async (workspace) => {
          await invalidateFindMine(queryClient);
          replace(ROUTES.workspaceMembers(workspace.id));
        },
        onError: (error) => {
          const code = errorCodeOf(error);
          const is404 = error instanceof ApiError && error.status === 404;
          setAcceptError(acceptErrorMessage(code, is404));
        },
      },
    );
  }

  async function onLoginAuthenticated(user: User) {
    const stored = await storeSessionUser(queryClient, user);
    if (!stored) return;
    if (recovery === null) return;
    // В recovery-форме входа email можно изменить и войти другим аккаунтом:
    // сбрасываем recovery. invitedEmail переживает сброс, поэтому экран
    // несовпадения покажется, даже если preview уже 404. При совпадении
    // проверку членства запустит эффект по новому currentUser.
    if (user.email.toLowerCase() !== recovery.email.toLowerCase()) {
      clearRecovery();
    }
  }

  function onLoginEmailNotVerified() {
    setLoginNotice(LOGIN_NOTICE_EMAIL_NOT_VERIFIED);
  }

  // Выход из чужого аккаунта со страницы приглашения: useLogout сам чистит
  // сессию и уводит обратно на эту ссылку (redirectTo выше), 401 обрабатывает он же.
  function onLogout() {
    setLogoutError(null);
    logout.mutate(undefined, {
      onError: (error) => {
        if (error instanceof ApiError && error.status === 401) {
          return;
        }
        setLogoutError(LOGOUT_ERROR_GENERIC);
      },
    });
  }

  function onRegister(data: RegisterByInvitationRequest) {
    setRegisterError(null);
    registerMutation.mutate(
      { token, data },
      {
        onSuccess: async (user) => {
          const stored = await storeSessionUser(queryClient, user);
          if (!stored) return;
          await invalidateFindMine(queryClient);
          const workspaceId = previewQuery.data?.workspaceId;
          if (workspaceId) replace(ROUTES.workspaceMembers(workspaceId));
        },
        onError: (error) => {
          const code = errorCodeOf(error);
          const is404 = error instanceof ApiError && error.status === 404;
          const is5xx = error instanceof ApiError && error.status >= 500;
          if (code === "email_taken") {
            setShowLoginForm(true);
            setLoginNotice(REGISTER_ERROR_EMAIL_TAKEN);
          } else if (code === "rate_limited") {
            setRegisterError(rateLimitedErrorMessage);
          } else if (is5xx) {
            // Результат неопределён: сохраняем контекст из preview (он может
            // исчезнуть — станет 404), предлагаем войти или попробовать снова.
            const preview = previewQuery.data;
            if (preview) {
              recoveryCheckRef.current = null;
              setRecoveryError(false);
              setRecovery({
                workspaceName: preview.workspaceName,
                workspaceId: preview.workspaceId,
                email: preview.email,
              });
              setInvitedEmail(preview.email);
            } else {
              setRegisterError(REGISTER_ERROR_GENERIC);
            }
          } else {
            setRegisterError(is404 ? LINK_STALE_TEXT : REGISTER_ERROR_GENERIC);
          }
        },
      },
    );
  }

  // Правка поля формы сбрасывает серверную ошибку регистрации.
  function clearRegisterError() {
    setRegisterError(null);
  }

  // Повторная попытка регистрации из recovery-формы входа: сбрасываем
  // восстановление и накопленные уведомления.
  function onRetryRegistration() {
    clearRecovery();
    setLoginNotice(null);
    setRegisterError(null);
  }

  function onRetryRecoveryCheck() {
    if (recovery === null || currentUser == null) return;
    setRecoveryError(false);
    void completeRecovery(recovery, currentUser);
  }

  // Развилка из docs/auth-flows.md §1б. `session.data` — `User | null`
  // (`null` — анонимный пользователь, не ошибка), `undefined` — запрос ещё идёт.
  let view: InvitePageView;
  const mismatchEmail = invitedEmail ?? recovery?.email ?? null;
  // Восстановление после неопределённого 5xx проверяем раньше preview:
  // даже если preview уже 404, анонимному пользователю показываем форму входа.
  if (recovery !== null && isSessionReady && currentUser === null) {
    view = {
      status: "login",
      workspaceName: recovery.workspaceName,
      email: recovery.email,
      notice: REGISTER_ERROR_UNCERTAIN,
      canRetryRegistration: true,
    };
  } else if (
    // Несовпадение проверяем раньше previewQuery.isError: сохранённый email
    // приглашённого держит экран несовпадения, даже если preview уже 404.
    isSessionReady &&
    currentUser != null &&
    mismatchEmail !== null &&
    currentUser.email.toLowerCase() !== mismatchEmail.toLowerCase()
  ) {
    view = {
      status: "mismatch",
      invitedEmail: mismatchEmail,
      currentEmail: currentUser.email,
      isLoggingOut: logout.isPending,
      logoutError,
    };
  } else if (recovery !== null && isSessionReady) {
    // Recovery с залогиненным пользователем: идёт проверка членства — loading,
    // при ошибке запроса показываем повтор, не теряя recovery.
    view = recoveryError ? { status: "recovery-error" } : { status: "loading" };
  } else if (previewQuery.isError) {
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
    if (!preview || currentUser === undefined) {
      view = { status: "loading" };
    } else if (
      currentUser &&
      currentUser.email.toLowerCase() === preview.email.toLowerCase()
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
    } else if (currentUser) {
      view = {
        status: "mismatch",
        invitedEmail: preview.email,
        currentEmail: currentUser.email,
        isLoggingOut: logout.isPending,
        logoutError,
      };
    } else if (preview.hasAccount || showLoginForm) {
      view = {
        status: "login",
        workspaceName: preview.workspaceName,
        email: preview.email,
        notice: loginNotice,
        canRetryRegistration: false,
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
    onLogout,
    onRegister,
    clearRegisterError,
    onRetryRegistration,
    onRetryRecoveryCheck,
  };
}
