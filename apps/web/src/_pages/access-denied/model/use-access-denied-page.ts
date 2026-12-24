"use client";

import { useRouter } from "next/navigation";

import { ROUTES } from "@/shared/config";

export function useAccessDeniedPage() {
  const router = useRouter();
  const goBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.replace(ROUTES.OVERVIEW);
  };

  return { goBack };
}
