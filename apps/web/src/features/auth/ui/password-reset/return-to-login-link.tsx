import { ArrowLeft } from "lucide-react";

import { ROUTES } from "@/shared/config";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import { passwordResetCopy } from "../../config/password-reset";

export function ReturnToLoginLink() {
  return (
    <Link
      href={ROUTES.LOGIN}
      className="mt-10 inline-flex w-fit items-center gap-2 text-primary hover:text-primary hover:underline"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      <Typography as="span" variant="body-small">
        {passwordResetCopy.returnToLogin}
      </Typography>
    </Link>
  );
}
