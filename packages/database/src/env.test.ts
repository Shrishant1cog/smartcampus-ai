import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { loadDatabaseEnv, resolveRootEnvPath } from "./env.js";

describe("loadDatabaseEnv", () => {
  const createdDirs: string[] = [];

  after(async () => {
    await Promise.all(createdDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("resolves root .env from nested directories and fills missing variables", async () => {
    const rootDir = await mkdtemp(path.join(tmpdir(), "sc-db-env-"));
    createdDirs.push(rootDir);
    const nestedDir = path.join(rootDir, "packages", "database", "dist", "src");
    await mkdir(nestedDir, { recursive: true });

    const envFile = path.join(rootDir, ".env");
    await writeFile(
      envFile,
      "DATABASE_URL=postgresql://postgres:postgres@localhost:51214/from_dotenv\nDATABASE_POOL_SIZE=15\n",
      "utf8",
    );

    assert.equal(resolveRootEnvPath(nestedDir), envFile);

    const targetEnv: NodeJS.ProcessEnv = {};
    const loadedPath = loadDatabaseEnv({ startDir: nestedDir, targetEnv });
    assert.equal(loadedPath, envFile);
    assert.equal(
      targetEnv["DATABASE_URL"],
      "postgresql://postgres:postgres@localhost:51214/from_dotenv",
    );
    assert.equal(targetEnv["DATABASE_POOL_SIZE"], "15");
  });

  it("preserves environment variables already supplied by the shell", async () => {
    const rootDir = await mkdtemp(path.join(tmpdir(), "sc-db-env-override-"));
    createdDirs.push(rootDir);
    const envFile = path.join(rootDir, ".env");
    await writeFile(
      envFile,
      "DATABASE_URL=postgresql://postgres:postgres@localhost:51214/from_dotenv\nDATABASE_POOL_SIZE=15\n",
      "utf8",
    );

    const targetEnv: NodeJS.ProcessEnv = {
      DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/from_shell",
    };
    loadDatabaseEnv({ envPath: envFile, targetEnv });

    assert.equal(
      targetEnv["DATABASE_URL"],
      "postgresql://postgres:postgres@localhost:5432/from_shell",
    );
    assert.equal(targetEnv["DATABASE_POOL_SIZE"], "15");
  });
});
