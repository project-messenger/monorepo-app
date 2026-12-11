"use client";

import type { useEmailVerification } from "../model/use-email-verification";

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

  return (
    <div>
      <EmailVerificationIntro
        email={email}
        onBack={onBack}
        isBackDisabled={state.isVerifying}
      />
      <EmailVerificationForm state={state} />
    </div>
  );
}

export { EmailVerification };
