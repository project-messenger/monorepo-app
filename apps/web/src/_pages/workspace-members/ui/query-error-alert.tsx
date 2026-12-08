import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";

import { queryErrorMessage } from "../model/error-messages";

type QueryErrorAlertProps = {
  /** Заголовок: что именно не загрузилось. */
  title: string;
  error: unknown;
};

/** Ошибка загрузки данных страницы: заголовок плюс текст по статусу ответа. */
function QueryErrorAlert(props: QueryErrorAlertProps) {
  const { title, error } = props;

  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{queryErrorMessage(error)}</AlertDescription>
    </Alert>
  );
}

export { QueryErrorAlert };
export type { QueryErrorAlertProps };
