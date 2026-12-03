/**
 * Prisma CLI configuration (Prisma 7).
 *
 * The CLI runs with `packages/database` as its working directory, while the
 * repository-level `.env` lives at the monorepo root. Both are loaded here so
 * `npm run db:*` works from the repository root without extra environment
 * plumbing.
 */
import "dotenv/config";
import { config as loadEnvFile } from "dotenv";
import { defineConfig } from "prisma/config";

loadEnvFile({ path: "../../.env" });

/**
 * Fallback for the local development server started by `npm run db:dev`
 * (Prisma's local PostgreSQL instance — see ADR-0010). It matches
 * `.env.example` and contains no real credential: the local server accepts
 * any password for its `postgres` role. A deployed environment always sets
 * `DATABASE_URL` explicitly, which takes precedence.
 */
const LOCAL_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:51214/smartcampus?sslmode=disable";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx src/seed.ts",
  },
  datasource: {
    url: process.env["DATABASE_URL"] ?? LOCAL_DATABASE_URL,
  },
});
