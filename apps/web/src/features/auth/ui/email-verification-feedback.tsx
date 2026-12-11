import { cva } from "class-variance-authority";

import { Typography } from "@/shared/ui/typography";

const emailVerificationFeedbackVariants = cva("", {
  variants: {
    variant: {
      error: "text-destructive",
      notice: "text-primary",
    },
  },
});

type EmailVerificationFeedbackProps = {
  error?: string;
  notice?: string;
};

function EmailVerificationFeedback(props: EmailVerificationFeedbackProps) {
  const { error, notice } = props;
  const message = error ?? notice;

  if (!message) return null;

  const isError = Boolean(error);
  const variant = isError ? "error" : "notice";

  return (
    <Typography
      role={isError ? "alert" : "status"}
      variant="body-small"
      className={emailVerificationFeedbackVariants({ variant })}
    >
      {message}
    </Typography>
  );
}

export { EmailVerificationFeedback };
