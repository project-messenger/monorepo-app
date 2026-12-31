import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";

import { getDirectMessageQueryError } from "../../model/errors/error-messages";

type DirectMessageQueryErrorProps = {
  title: string;
  error: unknown;
  onRetry?: () => void;
  isRetrying?: boolean;
  scope?: "conversation" | "thread";
};

/** Отображение ошибки загрузки данных личной переписки. */
function DirectMessageQueryError(props: DirectMessageQueryErrorProps) {
  const { title, error, onRetry, isRetrying = false, scope } = props;

  const { message, canRetry } = getDirectMessageQueryError(error, scope);

  return (
    <Alert
      variant="destructive"
      className="grid-cols-[minmax(0,1fr)_auto] items-center gap-3"
    >
      <div>
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </div>

      {canRetry && onRetry && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={isRetrying}
          onClick={onRetry}
        >
          {isRetrying ? "Загружаем…" : "Повторить"}
        </Button>
      )}
    </Alert>
  );
}

export { DirectMessageQueryError };
