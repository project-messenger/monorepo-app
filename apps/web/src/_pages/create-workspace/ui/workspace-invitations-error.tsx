import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";

export function WorkspaceInvitationsError({
  isRetrying,
  onRetry,
}: {
  isRetrying: boolean;
  onRetry: () => void;
}) {
  return (
    <Alert
      className="grid-cols-[minmax(0,1fr)_auto] items-center"
      variant="destructive"
    >
      <div>
        <AlertTitle>Не удалось загрузить приглашения</AlertTitle>
        <AlertDescription>Попробуйте повторить запрос.</AlertDescription>
      </div>
      <Button
        disabled={isRetrying}
        onClick={onRetry}
        size="sm"
        type="button"
        variant="secondary"
      >
        {isRetrying ? "Загружаем…" : "Повторить"}
      </Button>
    </Alert>
  );
}
