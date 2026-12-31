import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import { emailVerificationCopy } from "../../config/email-verification";
import { AuthHeader } from "../forms/auth-header";

type EmailVerificationIntroProps = {
  email: string;
  onBack: () => void;
  isBackDisabled: boolean;
};

function EmailVerificationIntro(props: EmailVerificationIntroProps) {
  const { email, onBack, isBackDisabled } = props;

  return (
    <>
      <Typography
        variant="caption"
        className="mb-3 tracking-wider text-primary uppercase"
      >
        {emailVerificationCopy.eyebrow}
      </Typography>

      <AuthHeader
        title={emailVerificationCopy.title}
        description={
          <>
            {emailVerificationCopy.description}{" "}
            <strong className="break-all">{email}</strong>.
          </>
        }
      />

      <div className="-mt-5 mb-2 flex flex-wrap items-center gap-x-1">
        <Typography variant="body-small" className="text-muted-foreground">
          {emailVerificationCopy.changeEmailPrompt}
        </Typography>
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto px-0 py-0"
          disabled={isBackDisabled}
          onClick={onBack}
        >
          {emailVerificationCopy.changeEmail}
        </Button>
      </div>

      <Typography variant="body-small" className="mb-6 text-muted-foreground">
        {emailVerificationCopy.privacyNote}
      </Typography>
    </>
  );
}

export { EmailVerificationIntro };
