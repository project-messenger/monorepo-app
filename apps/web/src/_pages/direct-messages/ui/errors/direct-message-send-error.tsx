import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

type DirectMessageSendErrorProps = {
  message: string;
  pendingText?: string;
  canRetry: boolean;
  onRetry: () => void;
};

/** Отображает ошибку отправки и возможность повторной попытки. */
function DirectMessageSendError(props: DirectMessageSendErrorProps) {
  const { message, pendingText, canRetry, onRetry } = props;

  return (
    <Alert variant="destructive" className="min-w-0 shrink-0 gap-2">
      <AlertDescription>{message}</AlertDescription>

      {pendingText !== undefined && (
        <>
          <Typography variant="caption">Повторяемое сообщение:</Typography>

          <Typography
            variant="body-small"
            className="max-h-24 overflow-y-auto wrap-break-word whitespace-pre-wrap"
          >
            {pendingText}
          </Typography>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="justify-self-end"
            disabled={!canRetry}
            onClick={onRetry}
          >
            Повторить отправку
          </Button>
        </>
      )}
    </Alert>
  );
}

export { DirectMessageSendError };
