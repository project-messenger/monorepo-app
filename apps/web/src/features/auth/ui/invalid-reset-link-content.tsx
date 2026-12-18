import { ArrowRight } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Link } from "@/shared/ui/link";

export function InvalidResetLinkContent() {
  return (
    <>
      <Alert variant="warning">
        <AlertTitle>Ссылка больше не работает</AlertTitle>
        <AlertDescription>
          Срок её действия мог истечь или ссылка уже была использована.
          Запросите новую, чтобы задать пароль.
        </AlertDescription>
      </Alert>

      <Button
        className="mt-4 w-full justify-between"
        size="auth"
        nativeButton={false}
        render={<Link href="/forgot-password" />}
      >
        Запросить новую ссылку
        <ArrowRight data-icon="inline-end" aria-hidden="true" />
      </Button>
    </>
  );
}
