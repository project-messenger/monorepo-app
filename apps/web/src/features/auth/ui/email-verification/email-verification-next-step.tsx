import { Typography } from "@/shared/ui/typography";

import { emailVerificationCopy } from "../../config/email-verification";

function EmailVerificationNextStep() {
  return (
    <div className="mt-8 flex flex-col gap-2 rounded-lg bg-muted px-4 py-3.5 text-muted-foreground">
      <Typography as="h2" variant="label-button">
        {emailVerificationCopy.nextStepTitle}
      </Typography>
      <Typography variant="body-small">
        {emailVerificationCopy.nextStepDescription}
      </Typography>
    </div>
  );
}

export { EmailVerificationNextStep };
