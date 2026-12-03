import { Client } from "pg";

/**
 * Small administrative helpers for PostgreSQL.
 *
 * They are used to create and drop the isolated test database, so they talk
 * to the server's administrative database (`postgres`) with a superuser
 * connection. They are never used against an application database.
 */

export interface DatabaseCoordinates {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
  readonly database: string;
  readonly sslmode: string;
}

/** Parse a PostgreSQL connection string. Throws when the URL is unusable. */
export function parseDatabaseUrl(url: string): DatabaseCoordinates {
  const parsed = new URL(url);
  const port = parsed.port === "" ? 5432 : Number.parseInt(parsed.port, 10);
  if (!Number.isFinite(port)) {
    throw new Error(`Invalid port in database URL`);
  }
  return {
    host: parsed.hostname === "" ? "localhost" : parsed.hostname,
    port,
    user: decodeURIComponent(parsed.username === "" ? "postgres" : parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.replace(/^\//, "") === "" ? "postgres" : parsed.pathname.slice(1),
    sslmode: parsed.searchParams.get("sslmode") ?? "disable",
  };
}

/** Build a connection string for another database on the same server. */
export function databaseUrlFor(adminUrl: string, database: string): string {
  const coordinates = parseDatabaseUrl(adminUrl);
  // The host must be set before the credentials: for non-special URL schemes
  // (`postgresql:`) assigning the host resets the userinfo.
  const url = new URL(`postgresql://${coordinates.host}:${coordinates.port}/${database}`);
  url.username = coordinates.user;
  url.password = coordinates.password;
  url.searchParams.set("sslmode", coordinates.sslmode);
  return url.toString();
}

async function withAdminClient<T>(
  adminUrl: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Whether the server answers. */
export async function isServerReachable(adminUrl: string): Promise<boolean> {
  try {
    await withAdminClient(adminUrl, async (client) => {
      await client.query("SELECT 1");
    });
    return true;
  } catch {
    return false;
  }
}

/** List the non-template databases of the server. */
export async function listDatabases(adminUrl: string): Promise<string[]> {
  return withAdminClient(adminUrl, async (client) => {
    const result = await client.query<{ datname: string }>(
      "SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname",
    );
    return result.rows.map((row) => row.datname);
  });
}

/** Create a database. Returns `false` when it already existed. */
export async function createDatabase(adminUrl: string, database: string): Promise<boolean> {
  return withAdminClient(adminUrl, async (client) => {
    try {
      await client.query(`CREATE DATABASE "${database}"`);
      return true;
    } catch (error) {
      if (isDuplicateDatabase(error)) return false;
      throw error;
    }
  });
}

/**
 * Drop a database.
 *
 * Open connections are terminated first: a leftover pool would otherwise
 * block the drop and leave the database behind.
 */
export async function dropDatabase(adminUrl: string, database: string): Promise<boolean> {
  return withAdminClient(adminUrl, async (client) => {
    await client.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
      [database],
    );
    const result = await client.query(`DROP DATABASE IF EXISTS "${database}"`);
    return (result.rowCount ?? 0) > 0;
  });
}

function isDuplicateDatabase(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "42P04"
  );
}
