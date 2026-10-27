// Explicit operator tool. No schedules, cloud copy or production restore.
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { openSync, closeSync, fsyncSync, lstatSync, mkdirSync, linkSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { postgresTools, drillSource, restoreDrill } from './restore-drill.js';

const openssl = () => process.env.OPENSSL_BIN || 'openssl';
const local = host => ['127.0.0.1', 'localhost', '[::1]'].includes(host);
function regular(file, privateKey = false) {
 const stat = lstatSync(file);
 if (!stat.isFile() || stat.isSymbolicLink() || (privateKey && (stat.mode & 0o077))) throw new Error('Regular file required; private keys must have mode0600');
 return resolve(file);
}
function target(file) {
 const path = resolve(file), parent = dirname(path);
 mkdirSync(parent, { recursive: true, mode: 0o700 });
 const stat = lstatSync(parent);
 if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077)) throw new Error('Private output directory with mode0700 required');
 return path;
}
function child(command, args, options = {}) {
 const p = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: 600000, ...options });
 // Provider/SQL diagnostic text is never emitted or put into a public report.
 p.stderr?.resume();
 const done = new Promise((accept, reject) => {
  p.once('error', () => reject(new Error('Backup tool unavailable')));
  p.once('close', (code, signal) => code === 0 && !signal ? accept() : reject(new Error('Backup tool failed')));
 });
 // Avoid an unhandled rejection before the pipeline has been attached.
 done.catch(() => {});
 return { process: p, done };
}
async function publish(file, write) {
 const output = target(file), pending = output + '.partial-' + randomUUID();
 const descriptor = openSync(pending, 'wx', 0o600);
 try {
  await write(descriptor);
  fsyncSync(descriptor);
  // Atomic no-clobber publication: existing backups are never replaced.
  linkSync(pending, output);
  return output;
 } finally {
  closeSync(descriptor);
  // Only this invocation's newly created partial file is removed.
  unlinkSync(pending);
 }
}
export async function backupDatabase({ url: value, recipient, output, allowRemote = false }) {
 const url = new URL(value);
 if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.pathname.slice(1) || (!allowRemote && !local(url.hostname))) throw new Error('Local PostgreSQL source required; remote backup needs explicit operator opt-in');
 const schema = url.searchParams.get('schema');
 if (schema && !/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid backup schema');
 const cert = regular(recipient);
 const prisma = new PrismaClient({ datasources: { db: { url: url.href } } });
 let dump;
 try {
  const [row] = await prisma.$queryRaw`SELECT current_setting('server_version_num')::int AS version`;
  [dump] = postgresTools(Math.floor(row.version / 10000));
 } finally { await prisma.$disconnect(); }
 const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
  PGOPTIONS: [process.env.PGOPTIONS, '-c max_parallel_workers_per_gather=0'].filter(Boolean).join(' ') };
 return publish(output, async fd => {
  const encrypted = child(openssl(), ['cms', '-encrypt', '-binary', '-stream', '-aes-256-gcm', '-outform', 'DER',
   '-recip', cert, '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256'], { stdio: ['pipe', fd, 'pipe'] });
  const source = child(dump, ['--format=custom', '--no-owner', '--no-acl', ...(schema ? ['--schema=' + schema] : [])], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  try { await Promise.all([pipeline(source.process.stdout, encrypted.process.stdin), source.done, encrypted.done]); }
  catch { source.process.kill('SIGTERM'); encrypted.process.kill('SIGTERM'); await Promise.allSettled([source.done, encrypted.done]); throw new Error('Encrypted backup failed; source preserved'); }
 });
}
export async function decryptBackup({ input, recipient, key, output }) {
 const encrypted = regular(input), cert = regular(recipient), privateKey = regular(key, true);
 return publish(output, async fd => {
  const decrypt = child(openssl(), ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', encrypted,
   '-recip', cert, '-inkey', privateKey], { stdio: ['ignore', fd, 'pipe'] });
  try { await decrypt.done; } catch { throw new Error('Backup authentication/decryption failed; no restore performed'); }
 });
}
export async function encryptedRestoreDrill({ url, input, recipient, key }) {
 // Reject non-test sources before decrypting or creating any target database.
 drillSource(url);
 const directory = resolve('.local/tmp/encrypted-restore-' + randomUUID());
 const archive = await decryptBackup({ input, recipient, key, output: directory + '/snapshot.dump' });
 return restoreDrill(url, { archive });
}
async function main() {
 const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  recipient: { type: 'string' }, key: { type: 'string' }, input: { type: 'string' }, output: { type: 'string' }, 'allow-remote': { type: 'boolean', default: false },
 } });
 if (positionals.length !== 1 || !['backup', 'restore-drill'].includes(positionals[0]) || !values.recipient) throw new Error('Use backup --recipient <public-cert> --output <new-file> or restore-drill --input <file> --recipient <cert> --key <private-key>');
 if (positionals[0] === 'backup') {
  if (!values.output) throw new Error('New encrypted output required');
  await backupDatabase({ url: process.env.DATABASE_URL, recipient: values.recipient, output: values.output, allowRemote: values['allow-remote'] });
  process.stdout.write('PASS: encrypted backup created; no remote copy performed\n');
 } else {
  if (!values.input || !values.key) throw new Error('Encrypted input and private key required');
  const result = await encryptedRestoreDrill({ url: process.env.TEST_DATABASE_URL, input: values.input, recipient: values.recipient, key: values.key });
  process.stdout.write('PASS: decrypted backup restored into new local test database ' + result.name + '; verify application invariants before use\n');
 }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 main().catch(() => { process.stderr.write('Backup/restore failed; no existing data overwritten. Check private configuration and tool availability.\n'); process.exitCode = 1; });
}
