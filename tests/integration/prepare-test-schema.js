import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { testDatabaseUrl } from './database.js';

// Additive setup only. Schemas and evidence remain available after the run.
export async function prepareTestSchema(value) {
  testDatabaseUrl({ TEST_DATABASE_URL: value, NODE_ENV: 'test' });
  const schema = new URL(value).searchParams.get('schema');
  if (!/^test_run_[a-f0-9]{32}$/.test(schema ?? '')) throw new Error('A fresh isolated test schema is required');
  const prisma = new PrismaClient({ datasources: { db: { url: value } } });
  try {
    // The schema identifier is generated locally and strictly validated above.
    await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  } finally {
    await prisma.$disconnect();
  }
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const result = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy',
    '--schema', 'services/api/prisma/schema.prisma'], {
    cwd: root, env: { ...process.env, DATABASE_URL: value }, encoding: 'utf8', timeout: 120000,
  });
  if (result.error || result.status !== 0) throw new Error('Isolated test schema migration failed; no reset or fallback');
}

export default async function setup(project) {
  const value = project.config.env.TEST_DATABASE_URL;
  if (value) await prepareTestSchema(value);
}
