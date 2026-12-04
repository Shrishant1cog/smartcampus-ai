import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

function readRootPublicApiBaseUrl(): string | undefined {
  if (process.env.NEXT_PUBLIC_API_BASE_URL) {
    return process.env.NEXT_PUBLIC_API_BASE_URL;
  }
  const rootEnvPath = path.resolve(process.cwd(), "../../.env");
  if (!existsSync(rootEnvPath)) return undefined;
  const lines = readFileSync(rootEnvPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const match = /^NEXT_PUBLIC_API_BASE_URL=(.+)$/.exec(line.trim());
    if (match) {
      return match[1]!.trim();
    }
  }
  return undefined;
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_API_BASE_URL: readRootPublicApiBaseUrl() ?? "http://localhost:4000",
  },
};

export default nextConfig;
