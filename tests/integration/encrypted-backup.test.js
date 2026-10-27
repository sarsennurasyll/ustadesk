import { beforeAll, afterAll, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { repairHarness } from './repair-workplace.js';
import { backupDatabase, decryptBackup, encryptedRestoreDrill } from '../../scripts/operations/encrypted-backup.js';

let h, restored, order, input, originalUrl;
const directory = '.local/tmp/encrypted-backup-' + randomUUID();
const recipient = directory + '/recipient.pem', key = directory + '/private.pem';
beforeAll(async () => {
 mkdirSync(directory, { recursive: true, mode: 0o700 });
 const generated = spawnSync(process.env.OPENSSL_BIN || 'openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
  '-keyout', key, '-out', recipient, '-days', '1', '-subj', '/CN=Synthetic Backup'], { stdio: 'ignore', timeout: 10000 });
 expect(generated.status).toBe(0); chmodSync(key, 0o600);
 h = await repairHarness(); originalUrl = process.env.TEST_DATABASE_URL;
 order = (await h.create()).body.data;
 input = directory + '/snapshot.p7m';
 await backupDatabase({ url: originalUrl, recipient, output: input });
 const result = await encryptedRestoreDrill({ url: originalUrl, input, recipient, key });
 restored = new PrismaClient({ datasources: { db: { url: result.url } } });
}, 120000);
afterAll(async () => { await restored?.$disconnect(); await h?.close(); });
it('creates a private encrypted archive and restores real repair data into a distinct database', async () => {
 expect(statSync(input).mode & 0o777).toBe(0o600);
 expect(readFileSync(input).subarray(0, 5).toString()).not.toBe('PGDMP');
 expect((await restored.$queryRaw`SELECT current_database() AS name`)[0].name).toMatch(/^ustadesk_restore_/);
 expect((await restored.repairOrder.findUniqueOrThrow({ where: { id: order.id } })).customerId).toBe(h.customer.id);
 expect(await h.prisma.repairOrder.findUnique({ where: { id: order.id } })).not.toBeNull();
});
it('retains restored tenant policy and constraints through the actual API and database', async () => {
 const app = h.restart(restored);
 expect((await h.call(h.actor, 'get', '/repairs/' + order.id, undefined, app)).status).toBe(200);
 expect((await h.call(h.foreign, 'get', '/repairs/' + order.id, undefined, app)).status).toBe(404);
 await expect(restored.device.create({ data: { organizationId: h.foreign.organization.id, customerId: h.customer.id,
  type: 'Phone', manufacturer: 'Synthetic', model: 'Invalid cross tenant' } })).rejects.toMatchObject({ code: 'P2003' });
});
it('rejects tampered authenticated ciphertext before publishing plaintext or creating a restore database', async () => {
 const corrupted = Buffer.from(readFileSync(input)); corrupted[Math.floor(corrupted.length / 2)] ^= 1;
 const bad = directory + '/tampered.p7m', output = directory + '/rejected.dump';
 writeFileSync(bad, corrupted, { mode: 0o600 });
 await expect(decryptBackup({ input: bad, recipient, key, output })).rejects.toThrow('authentication/decryption failed');
 expect(existsSync(output)).toBe(false);
 const count = (await h.prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM pg_database`)[0].count;
 await expect(encryptedRestoreDrill({ url: originalUrl, input: bad, recipient, key })).rejects.toThrow('authentication/decryption failed');
 expect((await h.prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM pg_database`)[0].count).toBe(count);
});
it('does not overwrite an existing backup and rejects non-test restore or a readable private key', async () => {
 const before = readFileSync(input);
 await expect(decryptBackup({ input, recipient, key, output: input })).rejects.toThrow();
 expect(readFileSync(input)).toEqual(before);
 await expect(encryptedRestoreDrill({ url: 'postgresql://localhost/ustadesk_dev', input, recipient, key })).rejects.toThrow('isolated synthetic');
 chmodSync(key, 0o644);
 try { await expect(decryptBackup({ input, recipient, key, output: directory + '/unsafe.dump' })).rejects.toThrow('mode0600'); }
 finally { chmodSync(key, 0o600); }
 await expect(backupDatabase({ url: 'postgresql://remote.example.test/ustadesk', recipient, output: directory + '/remote.p7m' })).rejects.toThrow('explicit operator opt-in');
});

it('runs the daily entry point with real local encryption and refuses missing private configuration', async () => {
 const output = directory + '/daily';
 const env = { ...process.env, DATABASE_URL: originalUrl, USTADESK_BACKUP_DIRECTORY: output,
  USTADESK_BACKUP_RECIPIENT: recipient, USTADESK_ALLOW_REMOTE_BACKUP: 'false' };
 const result = spawnSync('/bin/bash', ['scripts/operations/backup-daily.sh'], { env, encoding: 'utf8', timeout: 120000 });
 expect(result.status).toBe(0);
 const { readdirSync } = await import('node:fs');
 const files = readdirSync(output);
 expect(files).toHaveLength(1); expect(files[0]).toMatch(/^database-.*\.p7m$/);
 expect(statSync(output + '/' + files[0]).mode & 0o777).toBe(0o600);
 expect(result.stdout).toContain('no remote copy performed');
 expect(result.stdout + result.stderr).not.toContain(originalUrl);
 delete env.USTADESK_BACKUP_RECIPIENT;
 expect(spawnSync('/bin/bash', ['scripts/operations/backup-daily.sh'], { env, encoding: 'utf8', timeout: 5000 }).status).not.toBe(0);
 expect(readdirSync(output)).toEqual(files);
}, 120000);
