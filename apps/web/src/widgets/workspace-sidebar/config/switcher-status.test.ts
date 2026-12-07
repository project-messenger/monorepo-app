import { describe, expect, it } from "vitest";

import { workspaceSwitcherStatus } from "./switcher-status";

describe("workspaceSwitcherStatus", () => {
  it("показывает loading, пока пространства грузятся", () => {
    expect(
      workspaceSwitcherStatus({
        isLoading: true,
        isError: false,
        workspacesLength: 0,
      }),
    ).toBe("loading");
  });

  it("loading приоритетнее error: ошибку не показываем, пока идёт загрузка", () => {
    expect(
      workspaceSwitcherStatus({
        isLoading: true,
        isError: true,
        workspacesLength: 2,
      }),
    ).toBe("loading");
  });

  it("показывает error, если загрузка завершилась ошибкой", () => {
    expect(
      workspaceSwitcherStatus({
        isLoading: false,
        isError: true,
        workspacesLength: 2,
      }),
    ).toBe("error");
  });

  it("показывает empty, если пространства загружены, но список пуст", () => {
    expect(
      workspaceSwitcherStatus({
        isLoading: false,
        isError: false,
        workspacesLength: 0,
      }),
    ).toBe("empty");
  });

  it("показывает ready, если пространства загружены и список непустой", () => {
    expect(
      workspaceSwitcherStatus({
        isLoading: false,
        isError: false,
        workspacesLength: 3,
      }),
    ).toBe("ready");
  });
});
