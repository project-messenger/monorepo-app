import { describe, expect, it } from "vitest";

import { ROUTES } from "@/shared/config";

import { loginRedirectTarget, markLogoutRedirect } from "./logout-redirect";

describe("loginRedirectTarget", () => {
  it("без явного выхода добавляет текущий путь в returnTo", () => {
    expect(loginRedirectTarget("/overview")).toBe(
      "/login?returnTo=%2Foverview",
    );
    expect(loginRedirectTarget("/team/members?tab=2")).toBe(
      "/login?returnTo=%2Fteam%2Fmembers%3Ftab%3D2",
    );
  });

  it("после явного выхода ведёт на чистый /login один раз", () => {
    markLogoutRedirect();
    expect(loginRedirectTarget("/overview")).toBe(ROUTES.LOGIN);
    // Отметка одноразовая: следующий вход снова добавляет returnTo.
    expect(loginRedirectTarget("/overview")).toBe(
      "/login?returnTo=%2Foverview",
    );
  });
});
