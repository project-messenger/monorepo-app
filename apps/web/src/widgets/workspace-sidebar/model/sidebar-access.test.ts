import { describe, expect, it } from "vitest";

import { canCreateProject } from "./sidebar-access";

describe("canCreateProject", () => {
  it("разрешает создание владельцу", () => {
    expect(canCreateProject("owner")).toBe(true);
  });

  it("разрешает создание администратору", () => {
    expect(canCreateProject("admin")).toBe(true);
  });

  it("запрещает создание участнику", () => {
    expect(canCreateProject("member")).toBe(false);
  });

  it("запрещает создание, когда роль не определена", () => {
    expect(canCreateProject(undefined)).toBe(false);
  });
});
