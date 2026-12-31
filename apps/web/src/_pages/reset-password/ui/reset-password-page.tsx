import { Suspense } from "react";
import type { Metadata } from "next";

import { PasswordResetScreen } from "@/features/auth";
import { resetPasswordRequestTokenMax } from "@/shared/api/generated/model";
import { Typography } from "@/shared/ui/typography";

export const metadata: Metadata = { title: "Новый пароль" };

type ResetPasswordPageProps = {
  searchParams: Promise<{ token?: string | string[] }>;
};

export function ResetPasswordPage({ searchParams }: ResetPasswordPageProps) {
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

export async function ResetPasswordContent({
  searchParams,
}: ResetPasswordPageProps) {
  const tokenParam = (await searchParams).token;
  const token = Array.isArray(tokenParam) ? tokenParam[0] : tokenParam;

  if (!token || token.length > resetPasswordRequestTokenMax) {
    return <PasswordResetScreen state="invalid-link" />;
  }

  return <PasswordResetScreen state="new-password" token={token} />;
}
