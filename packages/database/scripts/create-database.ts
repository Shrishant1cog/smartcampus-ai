import { loadDatabaseEnv } from "../src/env.js";
import { createDatabase, databaseUrlFor, listDatabases } from "./postgres-admin.js";

loadDatabaseEnv();

/**
 * Create the development database if it does not exist yet.
 *
 * The local server started by `npm run db:dev` starts with a template
 * database only; the application database has to be created once.
 *
 * Usage: `npm run db:create --workspace @smartcampus/database`
 */

const DEFAULT_ADMIN_URL = "postgresql://postgres:postgres@localhost:51214/postgres?sslmode=disable";

const adminUrl = process.env["TEST_DATABASE_ADMIN_URL"] ?? DEFAULT_ADMIN_URL;
const target = process.env["DATABASE_NAME"] ?? "smartcampus";

const created = await createDatabase(adminUrl, target);
const databases = await listDatabases(adminUrl);

process.stdout.write(
  created ? `Created database "${target}".\n` : `Database "${target}" already exists.\n`,
);
process.stdout.write(`Databases on this server: ${databases.join(", ")}\n`);
process.stdout.write(`Connection string: ${databaseUrlFor(adminUrl, target)}\n`);
