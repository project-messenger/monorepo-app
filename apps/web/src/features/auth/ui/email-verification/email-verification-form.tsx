import { ArrowRight } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Field, FieldGroup } from "@/shared/ui/field";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { emailVerificationCopy } from "../../config/email-verification";
import type { useEmailVerification } from "../../model/email-verification/use-email-verification";
import { EmailVerificationNextStep } from "./email-verification-next-step";
import { TextField } from "../forms/text-field";

type EmailVerificationFormProps = {
  state: ReturnType<typeof useEmailVerification>;
};

function EmailVerificationForm(props: EmailVerificationFormProps) {
  const { state } = props;

  const showSubmitIcon = !state.isVerifying;

  return (
    <>
      <form noValidate onSubmit={state.handleSubmit}>
        <FieldGroup>
          <TextField
            id="verification-code"
            label={emailVerificationCopy.codeLabel}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            placeholder={emailVerificationCopy.codePlaceholder}
            {...state.codeField}
            error={state.fieldError}
            disabled={state.isInputDisabled}
            className="tracking-widest"
            onChange={(event) =>
              state.handleCodeChange(event.currentTarget.value)
            }
            onPaste={(event) => {
              event.preventDefault();
              state.handleCodePaste(event.clipboardData.getData("text"));
            }}
          />

          <Typography variant="body-small" className="text-muted-foreground">
            {emailVerificationCopy.codeHint}
          </Typography>

          <Field>
            <Button
              type="submit"
              size="auth"
              className="justify-start"
              disabled={state.isSubmitDisabled}
            >
              {state.isVerifying && (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              )}
              {emailVerificationCopy.submit}
              {showSubmitIcon && (
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              )}
            </Button>
          </Field>

          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="link"
              className="self-start px-0"
              disabled={state.isResendDisabled}
              onClick={() => void state.handleResend()}
            >
              {state.isResending && (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              )}
              {state.isResending
                ? emailVerificationCopy.resending
                : state.resendLabel}
            </Button>

            <Typography variant="body-small" className="text-muted-foreground">
              {emailVerificationCopy.deliveryHint}
            </Typography>
          </div>
        </FieldGroup>
      </form>

      <EmailVerificationNextStep />
    </>
  );
}

export { EmailVerificationForm };
