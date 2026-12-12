import type { NextConfig } from "next";

const apiProxyTarget = (
  process.env.API_PROXY_TARGET?.trim() || "https://95.182.102.76"
).replace(/\/+$/, "");

const nextConfig: NextConfig = {
  // Workspace-пакет отдаёт исходники на TypeScript — Next должен их транспилировать.
  transpilePackages: ["@app/shared"],
  cacheComponents: true,
  partialPrefetching: true,
  // Keep Socket.IO's trailing slash intact for WebSocket upgrade requests.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${apiProxyTarget}/api/:path*` },
      {
        source: "/socket.io/:path*",
        destination: `${apiProxyTarget}/socket.io/`,
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
