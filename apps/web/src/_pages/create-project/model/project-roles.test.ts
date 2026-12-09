import { describe, expect, it } from "vitest";

import {
  DEFAULT_PROJECT_ROLE,
  PROJECT_ROLE_ITEMS,
  PROJECT_ROLE_LABELS,
  canCreateProject,
  isProjectRole,
} from "./project-roles";

describe("canCreateProject", () => {
  it("разрешает создавать проект владельцу", () => {
    expect(canCreateProject("owner")).toBe(true);
  });

  it("разрешает создавать проект администратору", () => {
    expect(canCreateProject("admin")).toBe(true);
  });

  it("запрещает создавать проект участнику", () => {
    expect(canCreateProject("member")).toBe(false);
  });

  it("запрещает создавать проект без роли", () => {
    expect(canCreateProject(undefined)).toBe(false);
  });
});

describe("isProjectRole", () => {
  it("признаёт разработчика", () => {
    expect(isProjectRole("developer")).toBe(true);
  });

  it("признаёт администратора проекта", () => {
    expect(isProjectRole("project_admin")).toBe(true);
  });

  it("не признаёт роль пространства", () => {
    expect(isProjectRole("owner")).toBe(false);
  });

  it("не признаёт null", () => {
    expect(isProjectRole(null)).toBe(false);
  });

  it("не признаёт строку вне списка ролей", () => {
    expect(isProjectRole("x")).toBe(false);
  });
});

describe("PROJECT_ROLE_ITEMS", () => {
  it("покрывает все подписи ролей проекта", () => {
    const itemValues = PROJECT_ROLE_ITEMS.map((item) => item.value);

    expect(itemValues).toEqual(
      expect.arrayContaining(Object.keys(PROJECT_ROLE_LABELS)),
    );
    expect(itemValues).toHaveLength(Object.keys(PROJECT_ROLE_LABELS).length);
  });

  it("включает роль по умолчанию", () => {
    expect(
      PROJECT_ROLE_ITEMS.some((item) => item.value === DEFAULT_PROJECT_ROLE),
    ).toBe(true);
  });
});
