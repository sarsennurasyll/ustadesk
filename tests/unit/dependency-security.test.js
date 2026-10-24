import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { beforeAll, it, expect } from 'vitest';
import { loadConfigFromFile } from '@prisma/config';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const configRequire = createRequire(require.resolve('@prisma/config'));
const { deepmerge } = configRequire('deepmerge-ts');
const fixture = path.join(root, '.codex-progress/tmp/dependency-config-' + randomUUID());
const configFile = path.join(fixture, 'prisma.config.mjs');
beforeAll(async () => {
 await fs.mkdir(fixture, { recursive: true });
 await fs.writeFile(configFile, 'export default { schema: "schema.prisma", migrations: { path: "migrations", seed: "node synthetic-seed.js" } };\n');
 await fs.writeFile(path.join(fixture, 'invalid.config.mjs'), 'export default { schema: 123 };\n');
 await fs.writeFile(path.join(fixture, 'schema.prisma'), 'datasource db {\n provider = "postgresql"\n url = env("DATABASE_URL")\n}\nmodel Synthetic {\n id String @id\n}\n');
});

it('merges recursive graphs without exhausting the stack, in a bounded child process', () => {
 const source = `
  const { createRequire } = require('node:module');
  const fromConfig = createRequire(${JSON.stringify(require.resolve('@prisma/config'))});
  const { deepmerge } = fromConfig('deepmerge-ts');
  const left = {left: 1}; left.self = left;
  const right = {right: 2}; right.self = right;
  try {
   const result = deepmerge(left, right);
   process.stdout.write(JSON.stringify({left:result.left,right:result.right,cycle:result.self===result,unchanged:!Object.hasOwn(left,'right')}));
  } catch (error) { process.stdout.write(JSON.stringify({error:error.name})); process.exitCode=1; }
 `;
 const result = spawnSync(process.execPath, ['--max-old-space-size=64', '--stack_size=256', '-e', source], { cwd: root, timeout: 2000, encoding: 'utf8' });
 expect(result.error).toBeUndefined(); expect(result.signal).toBeNull();
 expect(result.status).toBe(0);
 expect(JSON.parse(result.stdout)).toEqual({ left: 1, right: 2, cycle: true, unchanged: true });
});

it('preserves config record/array merge semantics and leaves input objects unchanged', () => {
 const first = { paths: ['a'], options: { enabled: true, nested: { left: 1 } } };
 const second = { paths: ['b'], options: { nested: { right: 2 } } };
 const result = deepmerge(first, second);
 expect(result.paths).toEqual(['a', 'b']);
 expect(result.options).toEqual({ enabled: true, nested: { left: 1, right: 2 } });
 expect(first.options.nested).toEqual({ left: 1 });
 result.paths.push('c'); expect(first.paths).toEqual(['a']); expect(second.paths).toEqual(['b']);
});

it('loads a genuine Prisma config through c12 with resolved schema and migration paths', async () => {
 const result = await loadConfigFromFile({ configFile, configRoot: fixture });
 expect(result.error).toBeUndefined();
 expect(result.resolvedPath).toBe(configFile);
 expect(result.config.schema).toBe(path.join(fixture, 'schema.prisma'));
 expect(result.config.migrations.path).toBe(path.join(fixture, 'migrations'));
 expect(result.config.migrations.seed).toBe('node synthetic-seed.js');
});

it('continues rejecting malformed Prisma config instead of accepting a partial config', async () => {
 const result = await loadConfigFromFile({ configFile: path.join(fixture, 'invalid.config.mjs'), configRoot: fixture });
 expect(result.error).toBeDefined();
 expect(result.error._tag).toEqual(expect.any(String));
 expect(result.config).toBeUndefined();
});

it('validates a real Prisma schema using the CLI and explicit config without connecting to a database', () => {
 const cli = require.resolve('prisma/build/index.js');
 const result = spawnSync(process.execPath, [cli, 'validate', '--config', configFile], {
  cwd: root, encoding: 'utf8', timeout: 15000,
  env: { ...process.env, DATABASE_URL: 'postgresql://127.0.0.1:5432/ustadesk_test' },
 });
 expect(result.error).toBeUndefined();
 expect(result.signal).toBeNull(); expect(result.status).toBe(0);
 expect(result.stdout).toContain('is valid');
});
