import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Everything in ClearMatch is live operational data (runs, ledger, PO balances),
  // so we use plain request-time rendering instead of Cache Components prerendering.
  cacheComponents: false,
  // PGlite (local dev database) ships WASM + data files that must stay outside the bundle.
  serverExternalPackages: ["@electric-sql/pglite"],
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
