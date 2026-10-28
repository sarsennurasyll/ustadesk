import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

it('refuses non-CI execution before invoking any package, download or privilege tool', () => {
 mkdirSync('.local/tmp', { recursive: true });
 const temporary = mkdtempSync(join(process.cwd(), '.local/tmp/ci-pg-guard-'));
 const bin = join(temporary, 'bin'), sentinel = join(temporary, 'unexpected-package-tool');
 mkdirSync(bin);
 // Isolate only external package/privilege boundaries. The real Bash script,
 // uname and OS check execute; no package operation is permitted in this test.
 for (const tool of ['sudo', 'apt-get', 'curl', 'install', 'tee']) {
  writeFileSync(join(bin, tool), '#!/bin/sh\nprintf "unexpected invocation\\n" >> "$CI_INSTALL_SENTINEL"\nexit 99\n', { mode: 0o700 });
 }
 const syntax = spawnSync('bash', ['-n', 'scripts/ci/postgres-client.sh'], { encoding: 'utf8' });
 expect(syntax.status).toBe(0);
 for (const CI of ['', '0', 'false']) {
  const result = spawnSync('bash', ['scripts/ci/postgres-client.sh'], { encoding: 'utf8', timeout: 3000,
   env: { ...process.env, CI, CI_INSTALL_SENTINEL: sentinel, PATH: bin + ':' + process.env.PATH } });
  expect(result.status).toBe(1); expect(result.signal).toBeNull(); expect(result.error).toBeUndefined();
  expect(result.stdout).toBe(''); expect(result.stderr).toContain('requires a disposable Linux CI host');
  expect(existsSync(sentinel)).toBe(false);
 }
});
