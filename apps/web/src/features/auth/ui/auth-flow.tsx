"use client";

import { useAuthFlow } from "../model/use-auth-flow";
import type { AuthMode } from "../model/types";
import { EmailVerification } from "./email-verification";
import { LoginForm } from "./login-form";
import { RegisterForm } from "./register-form";

type AuthFlowProps = {
  mode: AuthMode;
  returnTo?: string | null;
};

/**
 * Сценарий входа и регистрации на одной странице: переключает форму и экран
 * подтверждения почты внутри текущей страницы, URL не меняется. Адрес возврата
 * после входа приходит из `?returnTo=` страницы входа.
 */
function AuthFlow(props: AuthFlowProps) {
  const { mode, returnTo } = props;
  const flow = useAuthFlow({ returnTo });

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
