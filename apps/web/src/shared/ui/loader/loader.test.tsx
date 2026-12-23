import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Loader } from "./loader";

describe("Loader", () => {
  it("renders with status role, default accessible name and data-slot", () => {
    render(<Loader />);

    const status = screen.getByRole("status", { name: "Загрузка" });

    expect(status).toHaveAttribute("data-slot", "loader");
  });

  it("applies default sm size and primary color classes", () => {
    render(<Loader />);

    const status = screen.getByRole("status", { name: "Загрузка" });

    expect(status).toHaveClass(
      "text-primary",
      "[--loader-unit:1.25rem]",
      "flex",
      "w-full",
      "items-center",
      "justify-center",
    );
  });

  it("applies xs size and overrides default color via className", () => {
    render(<Loader size="xs" className="text-sidebar-primary" />);

    const status = screen.getByRole("status", { name: "Загрузка" });

    expect(status).toHaveClass(
      "[--loader-unit:0.75rem]",
      "text-sidebar-primary",
    );
    expect(status).not.toHaveClass("text-primary");
  });

  it("applies md size", () => {
    render(<Loader size="md" />);

    const status = screen.getByRole("status", { name: "Загрузка" });

    expect(status).toHaveClass("[--loader-unit:1.75rem]");
  });

  it("renders seven squares with animation delays and reduced-motion fallback", () => {
    const { container } = render(<Loader />);

    const squares = container.querySelectorAll<HTMLElement>(
      '[data-slot="loader-square"]',
    );

    expect(squares).toHaveLength(7);

    squares.forEach((square) => {
      expect(square).toHaveAttribute("aria-hidden", "true");
      expect(square).toHaveClass(
        "animate-loader-square",
        "motion-reduce:animate-none",
        "bg-current",
      );
      expect(square.style.animationDelay).not.toBe("");
    });

    const delays = [...squares].map((square) => square.style.animationDelay);

    expect(new Set(delays).size).toBe(7);
  });

  it("uses a custom label as accessible name", () => {
    render(<Loader label="Загрузка участников" />);

    expect(
      screen.getByRole("status", { name: "Загрузка участников" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Загрузка" }),
    ).not.toBeInTheDocument();
  });

  it("forwards extra props and merges className", () => {
    render(<Loader data-testid="custom-loader" className="py-1.5" />);

    const el = screen.getByTestId("custom-loader");

    expect(el).toHaveClass("py-1.5", "flex", "text-primary");
    expect(el).toHaveAttribute("role", "status");
  });
});
