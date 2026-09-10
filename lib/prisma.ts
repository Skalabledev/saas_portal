import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/app/generated/prisma/client";

// One pool per process. Next's dev server re-evaluates modules on every edit, so
// without the global the pool count climbs until Postgres refuses connections.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

let cached: PrismaClient | undefined;

/**
 * The database client, created on first use.
 *
 * Deliberately NOT created at module load. `next build` imports this module
 * while collecting page data, and a build machine has no database -- so
 * constructing (or worse, throwing) at import time fails the build of pages
 * that would never have run a query. It did exactly that, and only passed
 * locally because a developer .env happened to have DATABASE_URL set.
 *
 * Failing loudly on first *use* keeps the useful half of that check: a
 * misconfigured server says what is wrong instead of producing an inscrutable
 * connection error per query.
 */
export function db(): PrismaClient {
  const existing = cached ?? globalForPrisma.prisma;
  if (existing) return existing;

  const url = process.env.DATABASE_URL;
  if (!url) {
    // The portal cannot authenticate anyone from the user table without this.
    // The env break-glass admin still works: lib/users.ts serves it without
    // ever calling here, which is the whole point of that account.
    throw new Error("DATABASE_URL is not set");
  }

  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
  });

  cached = client;
  if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = client;
  return client;
}
