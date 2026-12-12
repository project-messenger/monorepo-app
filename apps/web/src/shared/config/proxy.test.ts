import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("Next.js API proxy", () => {
  it.each([undefined, "", "  "])(
    "использует общий стенд без настройки (%j)",
    async (target) => {
      vi.stubEnv("API_PROXY_TARGET", target);
      vi.resetModules();
      const { default: config } = await import("../../../next.config");
      expect(config.skipTrailingSlashRedirect).toBe(true);
      expect(await config.rewrites!()).toEqual([
        {
          source: "/api/:path*",
          destination: "https://95.182.102.76/api/:path*",
        },
        {
          source: "/socket.io/:path*",
          destination: "https://95.182.102.76/socket.io/",
        },
      ]);
    },
  );

  it("переключает HTTP и WebSocket на локальный API одной настройкой", async () => {
    vi.stubEnv("API_PROXY_TARGET", " http://localhost:3001/ ");
    vi.resetModules();
    const { default: config } = await import("../../../next.config");
    expect(await config.rewrites!()).toEqual([
      {
        source: "/api/:path*",
        destination: "http://localhost:3001/api/:path*",
      },
      {
        source: "/socket.io/:path*",
        destination: "http://localhost:3001/socket.io/",
      },
    ]);
  });
});
