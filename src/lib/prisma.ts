import { PrismaClient } from '@/generated/prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL;
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  prismaPool: Pool | undefined;
};
const pool = globalForPrisma.prismaPool ?? new Pool({ connectionString, connectionTimeoutMillis: 10_000 });
const adapter = new PrismaPg(pool);

// A dev server can survive Prisma regeneration. Reuse its client only when
// it has the new audit delegates; retain the existing pg pool for in-flight work.
const cachedPrisma = globalForPrisma.prisma;
export const prisma =
  (cachedPrisma?.pharmacyImportBatch && cachedPrisma.pharmacyImportChange ? cachedPrisma : undefined) ??
  new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
  globalForPrisma.prismaPool = pool;
}
