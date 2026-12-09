"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";

import type { User } from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { Field, FieldGroup } from "@/shared/ui/field";
import { Typography } from "@/shared/ui/typography";

import {
  EMAIL_VERIFICATION_CODE_LENGTH,
  emailVerificationCopy,
} from "../config/email-verification";
import { useEmailVerification } from "../model/use-email-verification";
import { AuthHeader } from "./auth-header";
import { TextField } from "./text-field";

type EmailVerificationProps = {
  email: string;
  password: string;
  onBack: () => void;
  onVerified: (user: User) => void;
};

function EmailVerification(props: EmailVerificationProps) {
  const { email, password, onBack, onVerified } = props;
  const {
    code,
    fieldError,
    statusError,
    resendNotice,
    resendLabel,
    isInputDisabled,
    isSubmitDisabled,
    isResendDisabled,
    isResending,
    handleSubmit,
    handleCodeChange,
    handleResend,
  } = useEmailVerification({ email, password, onVerified });

  return (
    <div className="flex flex-col gap-8">
      <Button
        type="button"
        variant="link"
        className="self-start px-0"
        onClick={onBack}
      >
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />
        {emailVerificationCopy.back}
      </Button>

      <div>
        <Typography
          variant="caption"
          className="mb-3 tracking-wider text-primary uppercase"
        >
          {emailVerificationCopy.eyebrow}
        </Typography>
        <AuthHeader
          title={emailVerificationCopy.title}
          description={emailVerificationCopy.description(email)}
        />
        <Typography
          variant="body-small"
          className="-mt-5 mb-6 text-muted-foreground"
        >
          {emailVerificationCopy.privacyNote}
        </Typography>

        <form noValidate onSubmit={handleSubmit}>
          <FieldGroup>
            <TextField
              id="verification-code"
              label={emailVerificationCopy.codeLabel}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              placeholder={emailVerificationCopy.codePlaceholder}
              maxLength={EMAIL_VERIFICATION_CODE_LENGTH}
              value={code}
              error={fieldError}
              disabled={isInputDisabled}
              className="text-center tracking-widest"
              onChange={(event) => handleCodeChange(event.currentTarget.value)}
            />

            <Typography variant="body-small" className="text-muted-foreground">
              {emailVerificationCopy.codeHint}
            </Typography>

            {statusError && (
              <Typography
                role="alert"
                variant="body-small"
                className="text-destructive"
              >
                {statusError}
              </Typography>
            )}

            {resendNotice && (
              <Typography
                role="status"
                variant="body-small"
                className="text-primary"
              >
                {resendNotice}
              </Typography>
            )}

            <Field>
              <Button
                type="submit"
                size="auth"
                className="justify-start"
                disabled={isSubmitDisabled}
              >
                {emailVerificationCopy.submit}
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            </Field>

            <Button
              type="button"
              variant="link"
              className="self-start px-0"
              disabled={isResendDisabled}
              onClick={() => void handleResend()}
            >
              {isResending ? emailVerificationCopy.resending : resendLabel}
            </Button>

            <Typography variant="body-small" className="text-muted-foreground">
              {emailVerificationCopy.deliveryHint}
            </Typography>
          </FieldGroup>
        </form>
      </div>
    </div>
  );
}

export { EmailVerification };
