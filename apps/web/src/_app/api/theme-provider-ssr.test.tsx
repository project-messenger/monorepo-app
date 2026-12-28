import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "./theme-provider";

const { observeScriptProps } = vi.hoisted(() => ({
  observeScriptProps: vi.fn(),
}));

vi.mock("next-themes", async () => {
  const React = await import("react");

  return {
    ThemeProvider: (props: {
      children?: ReactNode;
      scriptProps?: Record<string, unknown>;
    }) => {
      observeScriptProps(props.scriptProps);
      return React.createElement("div", null, props.children);
    },
  };
});

describe("ThemeProvider server/client script configuration", () => {
  it("keeps the executable script on the server and makes the client script inert", () => {
    const browserWindow = globalThis.window;
    try {
      vi.stubGlobal("window", undefined);
      renderToString(
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <span>theme preview</span>
        </ThemeProvider>,
      );
      expect(observeScriptProps).toHaveBeenLastCalledWith(undefined);
    } finally {
      vi.stubGlobal("window", browserWindow);
    }

    observeScriptProps.mockClear();
    renderToString(
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
        <span>theme preview</span>
      </ThemeProvider>,
    );

    expect(observeScriptProps).toHaveBeenLastCalledWith({
      type: "application/json",
    });
  });
});
