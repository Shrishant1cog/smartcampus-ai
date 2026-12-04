import { loadDatabaseEnv } from "../src/env.js";
import { dropDatabase, createDatabase } from "./postgres-admin.js";

loadDatabaseEnv();

/**
 * Recreate the development database from scratch.
 *
 * The development database is disposable: this drops it, creates it again,
 * and lets `npm run db:migrate` apply the migrations. It never touches a
 * database other than the one named by `DATABASE_NAME`.
 */

const DEFAULT_ADMIN_URL = "postgresql://postgres:postgres@localhost:51214/postgres?sslmode=disable";

const adminUrl = process.env["TEST_DATABASE_ADMIN_URL"] ?? DEFAULT_ADMIN_URL;
const target = process.env["DATABASE_NAME"] ?? "smartcampus";

const dropped = await dropDatabase(adminUrl, target);
const created = await createDatabase(adminUrl, target);

process.stdout.write(
  `Database "${target}": ${dropped ? "dropped" : "not present"}, ${
    created ? "created" : "already existed"
  }.\n`,
);
