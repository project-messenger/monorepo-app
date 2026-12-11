"use client";

import type { User } from "@/shared/api";

import { useEmailVerification } from "../model/use-email-verification";
import { EmailVerificationForm } from "./email-verification-form";
import { EmailVerificationIntro } from "./email-verification-intro";

type EmailVerificationProps = {
  email: string;
  password: string;
  onBack: () => void;
  onVerified: (user: User) => void;
};

function EmailVerification(props: EmailVerificationProps) {
  const { email, password, onBack, onVerified } = props;
  const state = useEmailVerification({ email, password, onBack, onVerified });

  return (
    <div>
      <EmailVerificationIntro
        email={email}
        onBack={onBack}
        isDisabled={state.isInputDisabled}
      />
      <EmailVerificationForm state={state} />
    </div>
  );
}

export { EmailVerification };
