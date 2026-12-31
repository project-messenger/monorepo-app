"use client";

import { useAuthFlow } from "../../model/auth-flow/use-auth-flow";
import type { AuthMode } from "../../model/forms/types";
import { EmailVerification } from "../email-verification/email-verification";
import { LoginForm } from "../auth-flow/login-form";
import { RegisterForm } from "../auth-flow/register-form";

type AuthFlowProps = {
  mode: AuthMode;
};

/**
 * Сценарий входа и регистрации на одной странице: переключает форму и экран
 * подтверждения почты внутри текущей страницы, URL не меняется. Адрес возврата
 * после входа из `?returnTo=` читает guest AuthGuard.
 */
function AuthFlow({ mode }: AuthFlowProps) {
  const flow = useAuthFlow();

  if (flow.step === "verification") {
    return (
      <EmailVerification
        email={flow.email}
        state={flow.verification}
        onBack={flow.handleBack}
      />
    );
  }

  return mode === "register" ? (
    <RegisterForm
      initialValues={flow.initialValues}
      onAccepted={flow.handleAccepted}
    />
  ) : (
    <LoginForm
      initialValues={flow.initialValues}
      onAuthenticated={flow.handleAuthenticated}
      onEmailNotVerified={flow.handleEmailNotVerified}
    />
  );
}

export { AuthFlow };
