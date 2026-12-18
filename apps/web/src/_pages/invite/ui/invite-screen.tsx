"use client";

import { ArrowRight } from "lucide-react";

import { LoginForm } from "@/features/auth";
import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { Link } from "@/shared/ui/link";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { useInvitePage } from "../model/use-invite-page";
import { InviteRegisterForm } from "./invite-register-form";

// Роли из контракта InvitationPreview ("admin" | "member"); переиспользуемого
// словаря подписей в нижних слоях нет, поэтому карта локальная.
const ROLE_LABELS = {
  admin: "Администратор",
  member: "Участник",
} as const;

const LOGIN_LINK_TEXT = "Войти";
const LOGIN_LINK_CLASSNAME =
  "text-primary underline-offset-4 hover:text-primary hover:underline";

type InviteNoticeProps = {
  title: string;
  text: string;
};

function InviteNotice(props: InviteNoticeProps) {
  return (
    <div className="flex w-full flex-col gap-6">
      <Typography as="h1" variant="heading-auth">
        {props.title}
      </Typography>
      <Typography variant="body-landing" className="text-muted-foreground">
        {props.text}
      </Typography>
      <Typography variant="body">
        <Link href={ROUTES.LOGIN} className={LOGIN_LINK_CLASSNAME}>
          {LOGIN_LINK_TEXT}
        </Link>
      </Typography>
    </div>
  );
}

type InviteScreenProps = {
  token: string;
};

function InviteScreen(props: InviteScreenProps) {
  const { token } = props;
  const {
    view,
    onAccept,
    onLoginAuthenticated,
    onLoginEmailNotVerified,
    onLogout,
    onRegister,
    onRetryRegistration,
    onRetryRecoveryCheck,
    clearRegisterError,
  } = useInvitePage(token);

  if (view.status === "loading") {
    return (
      <div className="flex w-full flex-col gap-6">
        <div
          role="status"
          aria-label="Загрузка приглашения"
          className="flex items-center justify-center py-16"
        >
          <Spinner aria-hidden="true" />
        </div>
      </div>
    );
  }

  if (view.status === "recovery-error") {
    const title = "Не удалось проверить доступ";
    const text =
      "Не получилось проверить, есть ли у вас доступ к пространству. Попробуйте ещё раз.";
    const retryLabel = "Проверить ещё раз";
    return (
      <div className="flex w-full flex-col gap-6">
        <Typography as="h1" variant="heading-auth">
          {title}
        </Typography>
        <Typography variant="body-landing" className="text-muted-foreground">
          {text}
        </Typography>
        <Button
          type="button"
          size="auth"
          className="justify-start"
          onClick={onRetryRecoveryCheck}
        >
          {retryLabel}
        </Button>
      </div>
    );
  }

  if (view.status === "invalid-link") {
    const title = "Ссылка недействительна";
    const text =
      "Эта ссылка устарела или уже использована. Попросите администратора пространства отправить приглашение заново.";
    return <InviteNotice title={title} text={text} />;
  }

  if (view.status === "error") {
    const title = "Не удалось загрузить приглашение";
    const text = "Попробуйте открыть ссылку ещё раз чуть позже.";
    return <InviteNotice title={title} text={text} />;
  }

  if (view.status === "mismatch") {
    const title = "Неверный аккаунт";
    const invitedText = `Приглашение оформлено на ${view.invitedEmail}, а вы вошли как ${view.currentEmail}.`;
    const hintText =
      "Выйдите из текущего аккаунта и войдите под приглашённым email.";
    const logoutLabel = "Выйти из аккаунта";
    const isLoggingOut = view.isLoggingOut;
    const logoutError = view.logoutError;
    return (
      <div className="flex w-full flex-col gap-6">
        <Typography as="h1" variant="heading-auth">
          {title}
        </Typography>
        <Typography variant="body-landing" className="text-muted-foreground">
          {invitedText}
        </Typography>
        <Typography variant="body-landing" className="text-muted-foreground">
          {hintText}
        </Typography>
        {logoutError !== null && (
          <Typography
            variant="body-small"
            className="text-destructive"
            role="alert"
          >
            {logoutError}
          </Typography>
        )}
        <Button
          type="button"
          size="auth"
          className="justify-start"
          disabled={isLoggingOut}
          onClick={onLogout}
        >
          {isLoggingOut && (
            <Spinner data-icon="inline-start" aria-hidden="true" />
          )}
          {logoutLabel}
        </Button>
      </div>
    );
  }

  if (view.status === "accept") {
    const title = `Приглашение в пространство «${view.workspaceName}»`;
    const roleText = ROLE_LABELS[view.role];
    const emailText = `Это приглашение для ${view.email}.`;
    const acceptError = view.acceptError;
    const isPending = view.isAccepting;
    const showSubmitIcon = !isPending;
    const submitLabel = "Принять приглашение";
    return (
      <div className="flex w-full flex-col gap-6">
        <Typography as="h1" variant="heading-auth">
          {title}
        </Typography>
        <Typography variant="body-landing" className="text-muted-foreground">
          {roleText}
        </Typography>
        <Typography variant="body-landing" className="text-muted-foreground">
          {emailText}
        </Typography>
        {acceptError !== null && (
          <Typography
            variant="body-small"
            className="text-destructive"
            role="alert"
          >
            {acceptError}
          </Typography>
        )}
        <Button
          type="button"
          size="auth"
          className="justify-start"
          disabled={isPending}
          onClick={onAccept}
        >
          {isPending && <Spinner data-icon="inline-start" aria-hidden="true" />}
          {submitLabel}
          {showSubmitIcon && (
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          )}
        </Button>
      </div>
    );
  }

  if (view.status === "login") {
    const title = "Войдите, чтобы принять приглашение";
    const canRetryRegistration = view.canRetryRegistration;
    // В восстановлении после неопределённого 5xx аккаунт мог и не создаться —
    // не утверждаем, что аккаунт существует, предлагаем войти или повторить.
    const workspaceText = canRetryRegistration
      ? `Войдите под ${view.email} или повторите регистрацию — мы не смогли подтвердить, создан ли аккаунт.`
      : `У вас уже есть аккаунт. Войдите под ${view.email} — и сможете принять приглашение в «${view.workspaceName}».`;
    const notice = view.notice;
    const loginValues = { email: view.email, password: "" };
    const retryRegistrationLabel = "Повторить регистрацию";
    return (
      <div className="flex w-full flex-col gap-6">
        <Typography as="h1" variant="heading-auth">
          {title}
        </Typography>
        <Typography variant="body-landing" className="text-muted-foreground">
          {workspaceText}
        </Typography>
        {notice !== null && (
          <Typography
            variant="body-small"
            className="text-destructive"
            role="alert"
          >
            {notice}
          </Typography>
        )}
        {canRetryRegistration && (
          <Button
            variant="outline"
            type="button"
            size="auth"
            className="justify-start"
            onClick={onRetryRegistration}
          >
            {retryRegistrationLabel}
          </Button>
        )}
        <LoginForm
          initialValues={loginValues}
          onAuthenticated={onLoginAuthenticated}
          onEmailNotVerified={onLoginEmailNotVerified}
        />
      </div>
    );
  }

  // Оставшаяся ветка — view.status === "register".
  const title = "Регистрация по приглашению";
  return (
    <div className="flex w-full flex-col gap-6">
      <Typography as="h1" variant="heading-auth">
        {title}
      </Typography>
      <InviteRegisterForm
        email={view.email}
        workspaceName={view.workspaceName}
        isRegistering={view.isRegistering}
        registerError={view.registerError}
        onSubmit={onRegister}
        onClearRegisterError={clearRegisterError}
      />
    </div>
  );
}

export { InviteScreen };
