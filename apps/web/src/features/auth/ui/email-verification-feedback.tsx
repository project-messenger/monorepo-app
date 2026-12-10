import { Typography } from "@/shared/ui/typography";

type EmailVerificationFeedbackProps = {
  error?: string;
  notice?: string;
};

function EmailVerificationFeedback(props: EmailVerificationFeedbackProps) {
  const { error, notice } = props;
  const message = error ?? notice;

  if (!message) return null;

  const isError = Boolean(error);

  return (
    <Typography
      role={isError ? "alert" : "status"}
      variant="body-small"
      className={isError ? "text-destructive" : "text-primary"}
    >
      {message}
    </Typography>
  );
}

export { EmailVerificationFeedback };
