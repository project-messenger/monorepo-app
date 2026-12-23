import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useAvailableHeight } from "./use-available-height";

function TestContainer() {
  const { containerRef, height } = useAvailableHeight();

  return <div ref={containerRef} style={{ height }} data-testid="container" />;
}

describe("useAvailableHeight", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("вычисляет доступную высоту и пересчитывает её при изменении размеров окна", () => {
    vi.stubGlobal("innerHeight", 800);
    vi.stubGlobal("scrollY", 0);

    const getBoundingClientRect = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 52, 0, 0));

    render(<TestContainer />);

    const container = screen.getByTestId("container");

    expect(container).toHaveStyle({ height: "748px" });

    vi.stubGlobal("innerHeight", 645);

    getBoundingClientRect.mockReturnValue(new DOMRect(0, 0, 0, 0));

    fireEvent(window, new Event("resize"));

    expect(container).toHaveStyle({ height: "645px" });
  });
});
