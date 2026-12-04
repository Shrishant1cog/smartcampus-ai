import { parseArgs } from "node:util";
import { createDatabaseClientFromEnv } from "./client.js";
import { loadDatabaseEnv } from "./env.js";
import { seedReferenceData } from "./seed.js";

/**
 * Secure CLI-only first-admin bootstrap (no public HTTP privilege-escalation endpoint).
 *
 * Usage:
 *   npm run db:bootstrap-admin --workspace @smartcampus/database -- --email admin@college.edu --name "Admin Name"
 */
async function main(): Promise<void> {
  loadDatabaseEnv();
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string" },
    },
  });

  const email = values.email?.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    process.stderr.write(
      'Usage: npm run db:bootstrap-admin --workspace @smartcampus/database -- --email <admin-email> [--name "Admin Name"]\n',
    );
    process.exit(1);
  }

  const prisma = createDatabaseClientFromEnv();
  try {
    await seedReferenceData(prisma);
    const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: "admin" } });
    const existing = await prisma.user.findUnique({ where: { email } });

    const user = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: {
            roleId: adminRole.id,
            isActive: true,
            accountStatus: "active",
            ...(values.name ? { name: values.name.trim() } : {}),
          },
          select: { id: true, email: true, name: true },
        })
      : await prisma.user.create({
          data: {
            email,
            name: values.name?.trim() || "Campus Administrator",
            roleId: adminRole.id,
            isActive: true,
            accountStatus: "active",
            emailVerified: true,
            emailVerifiedAt: new Date(),
          },
          select: { id: true, email: true, name: true },
        });

    await prisma.auditLog.create({
      data: {
        actorId: user.id,
        action: "authorize",
        entityType: "user",
        entityId: user.id,
        metadata: { bootstrapAdmin: true, email: user.email },
      },
    });

    process.stdout.write(`Bootstrapped admin account for ${user.email} (${user.id}).\n`);
  } finally {
    await prisma.$disconnect();
  }
}

await main();
