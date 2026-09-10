import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/app/generated/prisma/client";

// One pool per process. Next's dev server re-evaluates modules on every edit, so
// without the global the pool count climbs until Postgres refuses connections.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function client(): PrismaClient {
  const url = process.env.DATABASE_URL;
  if (!url) {
    // Failing here beats failing per-query with something inscrutable. The
    // portal cannot authenticate anyone without the user table, so there is no
    // useful degraded mode -- except the env break-glass admin, which
    // lib/users.ts serves without touching this client.
    throw new Error("DATABASE_URL is not set");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

export const prisma: PrismaClient = globalForPrisma.prisma ?? client();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
