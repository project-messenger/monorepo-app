import type { Metadata } from "next";

import { AuthFlow } from "@/features/auth";

export const metadata: Metadata = { title: "Регистрация" };

export function RegisterPage() {
  return <AuthFlow mode="register" />;
}
