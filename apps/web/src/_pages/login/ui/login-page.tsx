import type { Metadata } from "next";

import { AuthFlow } from "@/features/auth";

export const metadata: Metadata = { title: "Вход" };

export function LoginPage({ returnTo }: { returnTo?: string | null }) {
  return <AuthFlow mode="login" returnTo={returnTo} />;
}
