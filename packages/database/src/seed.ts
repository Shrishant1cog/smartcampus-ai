import { pathToFileURL } from "node:url";
import type { PrismaClient } from "../generated/prisma/client.js";

/**
 * Reference data that every environment needs.
 *
 * Roles are the four roles of AGENTS.md §4. Colour slots are the stable
 * subject colours of AGENTS.md §8 — the *slot* owns the colour, so a subject
 * always renders in the same colour on every surface.
 */
export const ROLE_DEFINITIONS = [
  {
    name: "admin",
    description: "Platform administrator — manages the whole institution.",
  },
  {
    name: "hod",
    description: "Head of department — manages only the branches they are authorized for.",
  },
  {
    name: "teacher",
    description: "Teacher — assigned subjects, sections and semesters.",
  },
  {
    name: "student",
    description: "Student — the enrolled class and its subjects.",
  },
] as const;

export const COLOR_SLOT_DEFINITIONS = [
  { slot: 1, name: "blue", hexColor: "#2563EB" },
  { slot: 2, name: "emerald", hexColor: "#059669" },
  { slot: 3, name: "violet", hexColor: "#7C3AED" },
  { slot: 4, name: "amber", hexColor: "#D97706" },
  { slot: 5, name: "rose", hexColor: "#E11D48" },
  { slot: 6, name: "cyan", hexColor: "#0891B2" },
  { slot: 7, name: "lime", hexColor: "#65A30D" },
  { slot: 8, name: "indigo", hexColor: "#4F46E5" },
  { slot: 9, name: "orange", hexColor: "#EA580C" },
  { slot: 10, name: "teal", hexColor: "#0D9488" },
  { slot: 11, name: "fuchsia", hexColor: "#C026D3" },
  { slot: 12, name: "slate", hexColor: "#475569" },
] as const;

/** Seed the four roles. Idempotent: existing roles keep their id. */
export async function seedRoles(prisma: PrismaClient): Promise<void> {
  for (const role of ROLE_DEFINITIONS) {
    await prisma.role.upsert({
      where: { name: role.name },
      update: { description: role.description },
      create: { name: role.name, description: role.description },
    });
  }
}

/** Seed the stable subject colour slots. Idempotent. */
export async function seedSubjectColorSlots(prisma: PrismaClient): Promise<void> {
  for (const slot of COLOR_SLOT_DEFINITIONS) {
    await prisma.subjectColorSlot.upsert({
      where: { slot: slot.slot },
      update: { name: slot.name, hexColor: slot.hexColor },
      create: { slot: slot.slot, name: slot.name, hexColor: slot.hexColor },
    });
  }
}

/** Seed everything a fresh database needs. */
export async function seedReferenceData(prisma: PrismaClient): Promise<void> {
  await seedRoles(prisma);
  await seedSubjectColorSlots(prisma);
}

async function main(): Promise<void> {
  const { createDatabaseClientFromEnv } = await import("./client.js");
  const prisma = createDatabaseClientFromEnv();
  try {
    await seedReferenceData(prisma);
    process.stdout.write("Seeded roles and subject colour slots.\n");
  } finally {
    await prisma.$disconnect();
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  await main();
}
