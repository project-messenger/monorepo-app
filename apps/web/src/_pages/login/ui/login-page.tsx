import type { Metadata } from "next";

import { AuthFlow } from "@/features/auth";

export const metadata: Metadata = { title: "Вход" };

export function LoginPage() {
  return <AuthFlow mode="login" />;
}
