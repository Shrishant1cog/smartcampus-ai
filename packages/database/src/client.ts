import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

/** Default connection-pool size. Matches `DATABASE_POOL_SIZE` in `.env.example`. */
export const DEFAULT_POOL_SIZE = 10;

export interface DatabaseClientOptions {
  /** PostgreSQL connection string. Never logged. */
  readonly connectionString: string;
  /** Maximum number of pooled connections. */
  readonly maxConnections?: number;
}

/**
 * Create a Prisma client backed by PostgreSQL.
 *
 * Prisma 7 talks to the database through a driver adapter, so the `pg` pool
 * is configured here. One client instance per process: every client owns a
 * connection pool.
 */
export function createDatabaseClient(options: DatabaseClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.maxConnections ?? DEFAULT_POOL_SIZE,
  });
  return new PrismaClient({ adapter });
}

/**
 * Create a client from the environment.
 *
 * @throws {Error} when `DATABASE_URL` is not set.
 */
export function createDatabaseClientFromEnv(env: NodeJS.ProcessEnv = process.env): PrismaClient {
  const connectionString = env["DATABASE_URL"];
  if (connectionString === undefined || connectionString.trim() === "") {
    throw new Error("DATABASE_URL is not configured");
  }
  const poolSize = Number.parseInt(env["DATABASE_POOL_SIZE"] ?? "", 10);
  return createDatabaseClient({
    connectionString,
    maxConnections: Number.isFinite(poolSize) && poolSize > 0 ? poolSize : DEFAULT_POOL_SIZE,
  });
}
