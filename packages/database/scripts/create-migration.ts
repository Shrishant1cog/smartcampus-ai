import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Create a migration from the difference between the database and the schema.
 *
 * `prisma migrate dev` cannot be used here: it needs a *shadow* database, and
 * the local server of `prisma dev` keeps a single store for all database
 * names — the shadow database would contain the schema of the application
 * database (ADR-0010). `prisma migrate diff` compares the live database with
 * the schema directly and needs no shadow database.
 *
 * Usage:
 *   npm run db:migration:new -- add_notes_index
 *
 * The SQL is written to `prisma/migrations/<timestamp>_<name>/migration.sql`.
 * Apply it with `npm run db:migrate`.
 */

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = path.join(PACKAGE_DIR, "prisma", "migrations");
const SCHEMA_PATH = path.join(PACKAGE_DIR, "prisma", "schema.prisma");

const rawName = process.argv[2];
if (rawName === undefined || rawName.trim() === "") {
  process.stderr.write("Usage: npm run db:migration:new -- <migration_name>\n");
  process.exit(1);
}

const name = rawName
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "_")
  .replace(/^_+|_+$/g, "");

if (name === "") {
  process.stderr.write(`"${rawName}" is not a usable migration name.\n`);
  process.exit(1);
}

function timestamp(): string {
  const now = new Date();
  const pad = (value: number, length = 2): string => String(value).padStart(length, "0");
  return (
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`
  );
}

const directory = path.join(MIGRATIONS_DIR, `${timestamp()}_${name}`);
const outputPath = path.join(directory, "migration.sql");

await mkdir(directory, { recursive: true });

const child = spawn(
  "npx",
  [
    "prisma",
    "migrate",
    "diff",
    "--from-config-datasource",
    "--to-schema",
    SCHEMA_PATH,
    "--script",
    "--output",
    outputPath,
  ],
  { cwd: PACKAGE_DIR, stdio: "inherit", shell: process.platform === "win32" },
);

const code = await new Promise<number | null>((resolve) => {
  child.on("error", () => resolve(1));
  child.on("close", (exitCode) => resolve(exitCode));
});

if (code !== 0) {
  await rm(directory, { recursive: true, force: true });
  process.stderr.write("The migration could not be generated.\n");
  process.exit(code ?? 1);
}

process.stdout.write(`\nCreated ${path.relative(PACKAGE_DIR, outputPath)}\n`);
process.stdout.write("Review the SQL, then run: npm run db:migrate\n");
