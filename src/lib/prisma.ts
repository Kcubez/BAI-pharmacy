import { PrismaClient } from '@/generated/prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL;
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  prismaPool: Pool | undefined;
  prismaMetadataRevision: number | undefined;
};
const pool = globalForPrisma.prismaPool ?? new Pool({ connectionString, connectionTimeoutMillis: 10_000 });
const adapter = new PrismaPg(pool);

// A dev server can survive Prisma regeneration. Reuse only a client created
// for the supplied-metadata schema; retain the pool for in-flight work.
const cachedPrisma = globalForPrisma.prisma;
export const prisma =
  (globalForPrisma.prismaMetadataRevision===1 && cachedPrisma?.pharmacyImportBatch && cachedPrisma.pharmacyImportChange ? cachedPrisma : undefined) ??
  new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
  globalForPrisma.prismaPool = pool;
  globalForPrisma.prismaMetadataRevision = 1;
}
