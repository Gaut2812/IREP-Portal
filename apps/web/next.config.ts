import path from "node:path";
import type { NextConfig } from "next";

// Virtual Labs mock layer (src/features/labs/mocks): only a build with NEXT_PUBLIC_USE_MOCKS=true gets it.
// Every other build resolves the entry to an empty stub, so no mock code or fixture ships.
const labsMockEntry = process.env.NEXT_PUBLIC_USE_MOCKS === "true"
  ? "./src/features/labs/mocks/entry.ts"
  : "./src/features/labs/mocks/entry.off.ts";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  turbopack: {
    resolveAlias: { "@irep/labs-mock-layer": labsMockEntry },
  },
  webpack: (config) => {
    config.resolve.alias = { ...config.resolve.alias, "@irep/labs-mock-layer": path.resolve(labsMockEntry) };
    return config;
  },
};

export default nextConfig;
