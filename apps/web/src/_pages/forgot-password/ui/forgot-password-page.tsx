import type { Metadata } from "next";

import { ForgotPasswordScreen } from "@/features/auth";

export const metadata: Metadata = { title: "Восстановление пароля" };

export function ForgotPasswordPage() {
  return <ForgotPasswordScreen />;
}
