import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

type DirectMessageSendErrorProps = {
  message: string;
  pendingText?: string;
  canRetry: boolean;
  onRetry: () => void;
  canDiscard: boolean;
  onDiscard: () => void;
};

/** Отображает ошибку отправки и возможность повторной попытки. */
function DirectMessageSendError(props: DirectMessageSendErrorProps) {
  const { message, pendingText, canRetry, onRetry, canDiscard, onDiscard } =
    props;

  return (
    <Alert variant="destructive" className="min-w-0 shrink-0 gap-2">
      <AlertDescription>{message}</AlertDescription>

      {pendingText !== undefined && (
        <>
          <Typography
            variant="body-small"
            className="max-h-24 overflow-y-auto wrap-break-word whitespace-pre-wrap"
          >
            Сообщение: <span>{pendingText}</span>
          </Typography>
          <Typography variant="body-small">
            При отказе от повтора черновик сохранится. Если сообщение уже
            сохранено на сервере, новая отправка того же текста может создать
            дубликат.
          </Typography>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canDiscard}
              onClick={onDiscard}
            >
              Не повторять
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!canRetry}
              onClick={onRetry}
            >
              Повторить отправку
            </Button>
          </div>
        </>
      )}
    </Alert>
  );
}

export { DirectMessageSendError };
