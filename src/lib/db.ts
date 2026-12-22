import { PrismaPg } from "@prisma/adapter-pg";
import { after } from "next/server";
import { PrismaClient } from "@/generated/prisma/client";
import { ringBell, ringsBell } from "./bell";
import { onVercel } from "./where";

// In development the client is kept across reloads. If the schema was
// regenerated, the class changes, so a fresh client is made instead of
// reusing one that does not know the new tables.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; prismaClass?: unknown };

function make() {
  const connectionString = process.env.DATABASE_URL!;
  // The local `prisma dev` database serves one connection well at a time.
  // Locally: one connection, released quickly so test scripts can get in too.
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(connectionString);
  const adapter = new PrismaPg(local ? { connectionString, max: 1, idleTimeoutMillis: 500 } : { connectionString });
  return withBell(withCostCheck(new PrismaClient({ adapter })));
}

/** DEC-022: every AI job written also checks the story's AI cost (alert for Tim over $5). */
function withCostCheck(client: PrismaClient) {
  return client.$extends({
    query: {
      job: {
        async create({ args, query }) {
          const row = await query(args);
          const projectId = (row as { projectId?: string }).projectId ?? (args.data as { projectId?: string }).projectId;
          if (projectId) void import("./cost").then((m) => m.checkCost(projectId)).catch(() => {});
          return row;
        },
      },
    },
  }) as unknown as PrismaClient;
}

/** Every write on the site may be work for the Mac worker: ring its bell (lib/bell). Inside a transaction it rings a moment
 *  before the write is there; the worker stays awake for minutes, so it finds it. */
function withBell(client: PrismaClient) {
  if (!onVercel()) return client;
  return client.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const row = await query(args);
          if (ringsBell(model, operation)) {
            const rung = ringBell();
            try {
              after(() => rung); // the function stays up until the ring is out
            } catch {
              /* not inside a request: it is on its way anyway */
            }
          }
          return row;
        },
      },
    },
  }) as unknown as PrismaClient;
}

export const db =
  globalForPrisma.prisma && globalForPrisma.prismaClass === PrismaClient ? globalForPrisma.prisma : make();
if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = db;
  globalForPrisma.prismaClass = PrismaClient;
}
