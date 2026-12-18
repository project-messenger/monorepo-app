import type { Metadata } from "next";

import { PasswordResetScreen } from "@/features/auth";

export const metadata: Metadata = { title: "Новый пароль" };

export function ResetPasswordPage() {
  return <PasswordResetScreen state="new-password" />;
}
