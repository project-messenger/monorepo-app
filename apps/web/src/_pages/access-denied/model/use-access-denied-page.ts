"use client";

import { useRouter } from "next/navigation";

export function useAccessDeniedPage() {
  const router = useRouter();
  const goBack = () => router.back();

  return { goBack };
}
