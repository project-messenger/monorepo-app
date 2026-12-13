import { describe, expect, it } from "vitest";

import { ROUTES } from "@/shared/config";

import { getAuthDestination } from "./auth-destination";

describe("getAuthDestination", () => {
  it("без пространств ведёт на обзор", () => {
    expect(getAuthDestination([])).toBe(ROUTES.OVERVIEW);
  });

  it("с одним пространством ведёт на страницу его участников", () => {
    expect(
      getAuthDestination([{ id: "6f1c1c3e-1111-4111-8111-111111111111" }]),
    ).toBe(ROUTES.workspaceMembers("6f1c1c3e-1111-4111-8111-111111111111"));
  });

  it("при нескольких пространствах побеждает первое", () => {
    expect(
      getAuthDestination([
        { id: "6f1c1c3e-1111-4111-8111-111111111111" },
        { id: "6f1c1c3e-2222-4111-8111-111111111111" },
      ]),
    ).toBe(ROUTES.workspaceMembers("6f1c1c3e-1111-4111-8111-111111111111"));
  });
});
