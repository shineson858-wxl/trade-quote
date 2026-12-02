import type { NextConfig } from "next";
import { execSync } from "node:child_process";
import pkg from "./package.json" with { type: "json" };

// Shown in the header and on the login page so everyone can tell which build they are using.
const commit = (() => {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
})();

const nextConfig: NextConfig = {
  env: { APP_VERSION: pkg.version, APP_COMMIT: commit, APP_BUILT: new Date().toISOString().slice(0, 10) },
  // PGlite ships a WASM build that must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "exceljs", "pg", "playwright", "playwright-core"],
  experimental: { serverActions: { bodySizeLimit: "10mb" } },
};

export default nextConfig;
