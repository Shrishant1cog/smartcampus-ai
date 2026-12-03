import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { createDatabase, databaseUrlFor, dropDatabase } from "./postgres-admin.js";

/**
 * Run the database-backed tests against an isolated database.
 *
 * The tests never touch the development or production database:
 *
 *   1. a disposable PostgreSQL server is started (real PostgreSQL, not a
 *      compatibility layer, so the migrations are validated against the same
 *      engine as production);
 *   2. a database with a unique name is created on it;
 *   3. every migration is applied to that database with `prisma migrate deploy`;
 *   4. the `test:db` scripts of the workspaces run against it;
 *   5. the database is dropped and the server is stopped — whatever the
 *      outcome.
 *
 * The server keeps its data in a throwaway directory outside the repository
 * and is torn down even when a step fails, so no PostgreSQL process or data
 * directory survives the run.
 *
 * Usage: `npm run test:db` from the repository root.
 */

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_DIR, "..", "..");

const DB_USER = "postgres";
const DB_PASSWORD = "postgres";
const STOP_TIMEOUT_MS = 15_000;

function run(
  command: string,
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} ${args.join(" ")} exited with code ${code ?? "null"}`));
    });
  });
}

/** Ask the operating system for a free TCP port. */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error("Could not determine a free port"));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

/** The process id of the spawned PostgreSQL server, if it is running. */
function serverPid(server: EmbeddedPostgres): number | undefined {
  const process = (server as unknown as { process?: { pid?: number } }).process;
  return process?.pid;
}

/**
 * Stop the server.
 *
 * `embedded-postgres` waits for the server process to report its exit; if
 * that never happens the server would survive the run. The timeout is
 * therefore backed by a hard kill of the process tree.
 */
async function stopServer(server: EmbeddedPostgres): Promise<void> {
  const pid = serverPid(server);
  try {
    await Promise.race([
      server.stop(),
      new Promise<void>((resolve) => {
        setTimeout(resolve, STOP_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // The graceful stop failed — the hard kill below takes over.
  }

  if (pid !== undefined && isRunning(pid)) {
    await run("taskkill", ["/pid", String(pid), "/f", "/t"], { cwd: REPO_ROOT });
  }
}

/** Whether the process is still alive. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const port = await findFreePort();
  const adminUrl = `postgresql://${DB_USER}:${DB_PASSWORD}@127.0.0.1:${port}/postgres?sslmode=disable`;
  const databaseName = `smartcampus_test_${process.pid}_${Date.now().toString(36)}`;
  const databaseUrl = databaseUrlFor(adminUrl, databaseName);

  const dataDir = await mkdtemp(path.join(tmpdir(), "smartcampus-test-db-"));

  process.stdout.write(`Starting a disposable PostgreSQL server on port ${port}...\n`);
  const server = new EmbeddedPostgres({
    user: DB_USER,
    password: DB_PASSWORD,
    port,
    databaseDir: path.join(dataDir, "cluster"),
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });

  try {
    await server.initialise();
    await server.start();

    try {
      process.stdout.write(`Creating the isolated test database "${databaseName}"...\n`);
      await createDatabase(adminUrl, databaseName);

      const env: NodeJS.ProcessEnv = {
        DATABASE_URL: databaseUrl,
        TEST_DATABASE_URL: databaseUrl,
        NODE_ENV: "test",
      };

      try {
        process.stdout.write("Applying migrations to the isolated test database...\n");
        await run("npx", ["prisma", "migrate", "deploy"], { cwd: PACKAGE_DIR, env });

        process.stdout.write("Building the TypeScript solution...\n");
        await run("npm", ["run", "build:solution"], { cwd: REPO_ROOT, env });

        process.stdout.write("Running the database-backed tests...\n");
        await run("npm", ["run", "test:db", "--workspaces", "--if-present"], {
          cwd: REPO_ROOT,
          env,
        });
      } finally {
        process.stdout.write(`Dropping the isolated test database "${databaseName}"...\n`);
        await dropDatabase(adminUrl, databaseName);
      }
    } finally {
      await stopServer(server);
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

await main();
