import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, chmodSync, lstatSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { join } from 'node:path';

export function postgresTools(serverVersion) {
 const candidates = process.env.PG_BIN_DIR ? [process.env.PG_BIN_DIR] : ['', ...(process.platform === 'darwin' ? ['/opt/homebrew/opt/libpq/bin', '/usr/local/opt/libpq/bin'] : [])];
 for (const dir of candidates) {
  const commands = ['pg_dump', 'pg_restore'].map(name => dir ? join(dir, name) : name);
  if (commands.every(command => {
   const result = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: 5000 });
   const major = Number(result.stdout?.match(/\(PostgreSQL\) (\d+)/)?.[1]);
   return result.status === 0 && major >= serverVersion;
  })) return commands;
 }
 throw new Error('Compatible PostgreSQL clients required; set PG_BIN_DIR to their directory');
}

export function drillSource(value) {
 const url = new URL(value);
 if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/ustadesk_test' || !/^test_run_[a-f0-9]{32}$/.test(url.searchParams.get('schema') ?? '')) throw new Error('Requires isolated synthetic loopback test schema');
 return url;
}
function pg(command, url, args) {
 // Many retained test schemas make pg_dump's catalog query large enough to use
 // parallel hash workers and exceed Docker's small /dev/shm. Scope serial query
 // planning to these local drill connections; do not change server settings.
 const drillPgOptions = [process.env.PGOPTIONS, '-c max_parallel_workers_per_gather=0'].filter(Boolean).join(' ');
 const result = spawnSync(command, args, { env: { ...process.env, PGOPTIONS: drillPgOptions, PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) }, encoding: 'utf8', timeout: 120000 });
 if (result.error || result.status !== 0) throw new Error(`${command} failed; no fallback or destructive retry`);
}
// New database only; never restores over dev/test, never cleans source or target.
export async function restoreDrill(value, { archive: suppliedArchive } = {}) {
 const source = drillSource(value), schema = source.searchParams.get('schema');
 const name = 'ustadesk_restore_' + randomUUID().replaceAll('-', '');
 const target = new URL(source); target.pathname = '/' + name;
 const dir = '.local/tmp/' + name;
 mkdirSync(dir, { recursive: true, mode: 0o700 });
 const archive = suppliedArchive || dir + '/snapshot.dump';
 if (suppliedArchive) {
  const stat = lstatSync(suppliedArchive);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077)) throw new Error('Private regular restore archive required');
 }
 const admin = new PrismaClient({ datasources: { db: { url: source.href } } });
 let dump, restore;
 try {
  const [version] = await admin.$queryRaw`SELECT current_setting('server_version_num')::int AS version`;
  [dump, restore] = postgresTools(Math.floor(version.version / 10000));
  await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
 } finally { await admin.$disconnect(); }
 if (!suppliedArchive) {
  pg(dump, source, ['--format=custom', '--no-owner', '--no-acl', '--schema=' + schema, '--file=' + archive]);
  chmodSync(archive, 0o600);
 }
 const restored = new PrismaClient({ datasources: { db: { url: target.href } } });
 try { await restored.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public'); } finally { await restored.$disconnect(); }
 pg(restore, target, ['--exit-on-error', '--no-owner', '--no-acl', '--dbname=' + name, archive]);
 return { url: target.href, name, archive };
}
