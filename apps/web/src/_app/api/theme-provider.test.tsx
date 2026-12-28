import { act } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeToggle } from "@/features/theme-toggle";

import { ThemeProvider } from "./theme-provider";

function ThemePreview() {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <ThemeToggle />
    </ThemeProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    })),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ThemeProvider adapter", () => {
  it("saves the selected theme and restores it after remount", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ThemePreview />);

    await user.click(
      await screen.findByRole("button", { name: "Переключить тему" }),
    );

    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("theme")).toBe("dark");
    unmount();
    document.documentElement.className = "";

    render(<ThemePreview />);
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
  });

  it("restores the saved theme after remount", async () => {
    localStorage.setItem("theme", "dark");
    const firstRender = render(<ThemePreview />);

    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
    firstRender.unmount();
    document.documentElement.className = "";

    render(<ThemePreview />);
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
  });

  it("hydrates without React warnings", async () => {
    const recoverableError = vi.fn();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const container = document.createElement("div");
    // Keep jsdom's window/matchMedia available to next-themes. renderToString
    // still exercises the script markup that React later hydrates in a browser.
    container.innerHTML = renderToString(<ThemePreview />);
    expect(container.querySelector("script")).not.toBeNull();
    expect(
      container.querySelector('script[type="application/json"]'),
    ).not.toBeNull();
    document.body.append(container);

    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, <ThemePreview />, {
        onRecoverableError: recoverableError,
      });
    });
    await waitFor(() => expect(container.querySelector("button")).toBeTruthy());

    expect(recoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    container.remove();
  });
});
