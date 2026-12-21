import { Suspense } from "react";

import {
  ResetPasswordPage as ResetPasswordContent,
  metadata,
} from "@/_pages/reset-password";
import { Typography } from "@/shared/ui/typography";

export { metadata };

type ResetPasswordRouteProps = {
  searchParams: Promise<{ token?: string | string[] }>;
};

export default function ResetPasswordRoute({
  searchParams,
}: ResetPasswordRouteProps) {
  return (
    <Suspense
      fallback={
        <div className="mt-10" role="status" aria-live="polite">
          <Typography variant="body-small" className="text-muted-foreground">
            Загружаем форму…
          </Typography>
        </div>
      }
    >
      <ResetPasswordContent searchParams={searchParams} />
    </Suspense>
  );
}
