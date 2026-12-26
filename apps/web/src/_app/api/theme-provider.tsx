"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

type ThemeProviderProps = React.ComponentProps<typeof NextThemesProvider>;

export function ThemeProvider(props: ThemeProviderProps) {
  // Keep next-themes' pre-paint script on the server. On client renders, mark
  // it as inert data so React 19 does not warn about rendering a script tag.
  const scriptProps =
    typeof window === "undefined" ? undefined : { type: "application/json" };

  return <NextThemesProvider {...props} scriptProps={scriptProps} />;
}
