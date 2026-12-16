import type { Metadata } from "next";

import { ForgotPasswordForm } from "@/features/auth";

export const metadata: Metadata = { title: "Восстановление пароля" };

export function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
