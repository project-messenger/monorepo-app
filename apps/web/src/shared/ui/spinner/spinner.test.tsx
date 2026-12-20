import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Spinner } from "./spinner";

describe("Spinner", () => {
  it("renders an svg with status role, accessible label and default classes", () => {
    render(<Spinner />);

    const spinner = screen.getByRole("status");

    expect(spinner).toBeInTheDocument();
    expect(spinner.tagName).toBe("svg");
    expect(spinner).toHaveAccessibleName("Загрузка");
    expect(spinner).toHaveClass("animate-spin", "size-4");
  });

  it("merges a custom className while keeping the animation", () => {
    render(<Spinner className="size-6" />);

    const spinner = screen.getByRole("status");

    expect(spinner).toHaveClass("size-6");
    expect(spinner).toHaveClass("animate-spin");
  });

  it("forwards extra props to the svg", () => {
    const { container } = render(
      <Spinner data-icon="inline-start" aria-hidden="true" />,
    );

    const spinner = container.querySelector("svg");

    expect(spinner).toHaveAttribute("data-icon", "inline-start");
    expect(spinner).toHaveAttribute("aria-hidden", "true");
  });
});
