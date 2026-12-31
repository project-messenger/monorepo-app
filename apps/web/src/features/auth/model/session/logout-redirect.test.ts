import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { ROUTES } from "@/shared/config";

import { loginRedirectTarget, markLogoutRedirect } from "./logout-redirect";

describe("loginRedirectTarget", () => {
  it("без явного выхода добавляет текущий путь в returnTo", () => {
    const queryClient = new QueryClient();

    expect(loginRedirectTarget(queryClient, "/overview")).toBe(
      "/login?returnTo=%2Foverview",
    );
    expect(loginRedirectTarget(queryClient, "/team/members?tab=2")).toBe(
      "/login?returnTo=%2Fteam%2Fmembers%3Ftab%3D2",
    );
  });

  it("после явного выхода все consumers получают чистый /login", () => {
    const queryClient = new QueryClient();
    markLogoutRedirect(queryClient);

    // Чтение не consume'ит признак: два guard'а не должны выбирать разные адреса.
    expect(loginRedirectTarget(queryClient, "/overview")).toBe(ROUTES.LOGIN);
    expect(loginRedirectTarget(queryClient, "/overview")).toBe(ROUTES.LOGIN);
  });

  it("изолирует признак явного выхода между QueryClient", () => {
    const currentClient = new QueryClient();
    const otherClient = new QueryClient();
    markLogoutRedirect(currentClient);

    expect(loginRedirectTarget(otherClient, "/overview")).toBe(
      "/login?returnTo=%2Foverview",
    );
  });
});
