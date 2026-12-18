import type { Metadata } from "next";

import { PasswordResetScreen } from "@/features/auth";

export const metadata: Metadata = { title: "Новый пароль" };

type ResetPasswordPageProps = {
  searchParams: Promise<{ token?: string | string[] }>;
};

export async function ResetPasswordPage({
  searchParams,
}: ResetPasswordPageProps) {
  const tokenParam = (await searchParams).token;
  const token = Array.isArray(tokenParam) ? tokenParam[0] : tokenParam;

  if (!token) {
    return <PasswordResetScreen state="invalid-link" />;
  }

  return <PasswordResetScreen state="new-password" token={token} />;
}
