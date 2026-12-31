import { ArrowRight } from "lucide-react";

import { ROUTES } from "@/shared/config";
import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Link } from "@/shared/ui/link";

import { passwordResetCopy } from "../../config/password-reset";

export function InvalidResetLinkContent() {
  return (
    <>
      <Alert variant="warning">
        <AlertTitle>{passwordResetCopy.invalidLink.alertTitle}</AlertTitle>
        <AlertDescription>
          {passwordResetCopy.invalidLink.description}
        </AlertDescription>
      </Alert>

      <Button
        className="mt-4 w-full justify-between"
        size="auth"
        nativeButton={false}
        render={<Link href={ROUTES.FORGOT_PASSWORD} />}
      >
        {passwordResetCopy.invalidLink.requestNew}
        <ArrowRight data-icon="inline-end" aria-hidden="true" />
      </Button>
    </>
  );
}
