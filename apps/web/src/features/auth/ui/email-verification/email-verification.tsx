"use client";

import type { useEmailVerification } from "../../model/email-verification/use-email-verification";

import { EmailVerificationForm } from "./email-verification-form";
import { EmailVerificationIntro } from "./email-verification-intro";

type VerificationState = ReturnType<typeof useEmailVerification>;

type EmailVerificationProps = {
  email: string;
  state: VerificationState;
  onBack: () => void;
};

function EmailVerification(props: EmailVerificationProps) {
  const { email, state, onBack } = props;
  const isBackDisabled = state.isVerifying || state.isResending;

  return (
    <div>
      <EmailVerificationIntro
        email={email}
        onBack={onBack}
        isBackDisabled={isBackDisabled}
      />
      <EmailVerificationForm state={state} />
    </div>
  );
}

export { EmailVerification };
