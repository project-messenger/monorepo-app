import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { Link } from "./link";

it("keeps an anchor keyboard accessible and forwards click and ref", async () => {
  const user = userEvent.setup();
  const ref = createRef<HTMLAnchorElement>();
  const onClick = vi.fn((event: React.MouseEvent<HTMLAnchorElement>) =>
    event.preventDefault(),
  );
  render(
    <Link href="/register" ref={ref} onClick={onClick}>
      Register
    </Link>,
  );
  const link = screen.getByRole("link", { name: "Register" });
  expect(link).toHaveAttribute("href", "/register");
  expect(ref.current).toBe(link);
  await user.tab();
  expect(link).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(onClick).toHaveBeenCalledOnce();
});

it("применяет цвета сайдбара для варианта sidebar", () => {
  render(
    <Link variant="sidebar" href="/x">
      Sidebar link
    </Link>,
  );
  const link = screen.getByRole("link", { name: "Sidebar link" });
  expect(link).toHaveClass(
    "text-body",
    "text-sidebar-primary",
    "hover:opacity-80",
    "focus-visible:outline-sidebar-ring",
  );
});

it("вариант sidebar перекрывает hover-цвет базового варианта", () => {
  render(
    <Link variant="sidebar" href="/x">
      Sidebar link
    </Link>,
  );
  const link = screen.getByRole("link", { name: "Sidebar link" });
  expect(link).toHaveClass("hover:text-sidebar-primary");
  // tailwind-merge оставляет последний hover-цвет — sidebar, базовый вырезан.
  expect(link).not.toHaveClass("hover:text-foreground");
});

it("preserves external target, rel and Next URL objects for the inline variant", () => {
  render(
    <Link
      variant="inline"
      href={{ pathname: "/register", query: { from: "landing" } }}
      target="_blank"
      rel="noopener noreferrer"
    >
      Register
    </Link>,
  );
  const link = screen.getByRole("link", { name: "Register" });
  expect(link).toHaveAttribute("href", "/register?from=landing");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(link).toHaveClass(
    "text-body",
    "text-muted-foreground",
    "hover:underline",
  );
});
