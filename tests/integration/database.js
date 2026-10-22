import { PrismaClient } from '@prisma/client';
export function testDatabaseUrl(env = process.env) {
  const value = env.TEST_DATABASE_URL;
  if (!value) throw new Error('Dedicated TEST_DATABASE_URL required');
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/ustadesk_test') {
    throw new Error('Only runner dedicated loopback ustadesk_test database is allowed');
  }
  if (env.NODE_ENV !== 'test' && env.DATABASE_URL) {
    const dev = new URL(env.DATABASE_URL);
    if (dev.host === url.host && dev.pathname === url.pathname) throw new Error('Development and test databases must differ');
  }
  return value;
}
export function testClient() { return new PrismaClient({ datasources: { db: { url: testDatabaseUrl() } } }); }
