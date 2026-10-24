import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPreferencesController } from '../../apps/mobile/src/preferences.js';
import { resolveTheme } from '../../apps/mobile/src/ui/theme.js';

// Real local storage, additive setup; no native-module or Zustand mocks.
async function fixture(initial) {
 const dir = path.join(process.cwd(), '.codex-progress/tmp/preferences-tests', randomUUID());
 await fs.mkdir(dir, { recursive: true });
 const file = path.join(dir, 'preferences.json');
 if (initial !== undefined) await fs.writeFile(file, initial);
 let reads = 0, writes = 0;
 return { dir, file, counts: () => ({ reads, writes }), storage: {
  read: async () => { reads++; try { return await fs.readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } },
  write: async value => { writes++; await fs.writeFile(file, value); },
 } };
}
const saved = (locale = 'en', theme = 'dark') => JSON.stringify({ version: 1, locale, theme });
const waitGate = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };

describe('validated mobile preference persistence with real file storage', () => {
 it('defaults safely, then restores language/theme in a new controller', async () => {
  const f = await fixture(), first = createPreferencesController({ storage: f.storage });
  expect(first.store.getState().hydrated).toBe(false);
  await first.hydrate();
  expect(first.store.getState()).toMatchObject({ locale: 'ru', theme: 'system', hydrated: true });
  first.store.getState().setLocale('en'); first.store.getState().setTheme('dark');
  await first.whenIdle();
  const second = createPreferencesController({ storage: f.storage }); await second.hydrate();
  expect(second.store.getState()).toMatchObject({ locale: 'en', theme: 'dark', persistenceStatus: 'idle' });
  expect(JSON.parse(await fs.readFile(f.file, 'utf8'))).toEqual({ version: 1, locale: 'en', theme: 'dark' });
 });
 it('round-trips every locale/theme and preserves dynamic system-theme resolution', async () => {
  const f = await fixture();
  for (const locale of ['ru', 'kk', 'en']) for (const theme of ['system', 'light', 'dark']) {
   const writer = createPreferencesController({ storage: f.storage }); await writer.hydrate();
   writer.store.getState().setLocale(locale); writer.store.getState().setTheme(theme); await writer.whenIdle();
   const reader = createPreferencesController({ storage: f.storage }); await reader.hydrate();
   expect(reader.store.getState()).toMatchObject({ locale, theme });
   expect(resolveTheme(reader.store.getState().theme, 'dark')).toBe(theme === 'system' ? 'dark' : theme);
   expect(resolveTheme(reader.store.getState().theme, 'light')).toBe(theme === 'system' ? 'light' : theme);
  }
 });
 it('ignores malformed/future values without overwriting the original record', async () => {
  for (const raw of ['{', '[]', 'null', '"en"', saved('constructor', 'invalid'), '{"version":2,"locale":"kk","theme":"dark"}']) {
   const f = await fixture(raw), controller = createPreferencesController({ storage: f.storage });
   await controller.hydrate();
   expect(controller.store.getState()).toMatchObject({ locale: 'ru', theme: 'system', hydrated: true });
   expect(await fs.readFile(f.file, 'utf8')).toBe(raw);
   expect(f.counts().writes).toBe(0);
  }
 });
 it('validates fields separately and never persists extra data or store actions', async () => {
  const f = await fixture(JSON.stringify({ version: 1, locale: 'kk', theme: 'unsupported', accessToken: 'placeholder-not-a-preference', user: { name: 'Synthetic' }, hydrated: false }));
  const c = createPreferencesController({ storage: f.storage }); await c.hydrate();
  expect(c.store.getState()).toMatchObject({ locale: 'kk', theme: 'system', hydrated: true });
  expect(c.store.getState()).not.toHaveProperty('accessToken');
  c.store.getState().setTheme('light'); await c.whenIdle();
  expect(JSON.parse(await fs.readFile(f.file, 'utf8'))).toEqual({ version: 1, locale: 'kk', theme: 'light' });
  for (const bad of ['constructor', '__proto__', 'toString', null, {}, 1]) {
   expect(() => c.store.getState().setLocale(bad)).toThrow('Unsupported locale');
   expect(() => c.store.getState().setTheme(bad)).toThrow('Unsupported theme');
  }
 });
 it('single-flights hydration and preserves a choice made before the read finishes', async () => {
  const f = await fixture(saved()), gate = waitGate();
  const c = createPreferencesController({ storage: { ...f.storage, read: async () => { await gate.promise; return f.storage.read(); } } });
  const first = c.hydrate(), second = c.hydrate(); expect(first).toBe(second);
  c.store.getState().setLocale('kk'); gate.release(); await first; await c.whenIdle();
  expect(f.counts().reads).toBe(1);
  expect(c.store.getState()).toMatchObject({ locale: 'kk', theme: 'dark', hydrated: true });
  expect(JSON.parse(await fs.readFile(f.file, 'utf8'))).toEqual({ version: 1, locale: 'kk', theme: 'dark' });
 });
 it('serializes rapid changes so an older write cannot win', async () => {
  const f = await fixture(), gate = waitGate(), started = [];
  const c = createPreferencesController({ storage: { ...f.storage, write: async value => { started.push(JSON.parse(value)); if (started.length === 1) await gate.promise; await f.storage.write(value); } } });
  await c.hydrate(); c.store.getState().setLocale('en'); c.store.getState().setTheme('dark'); c.store.getState().setLocale('kk');
  await new Promise(resolve => setImmediate(resolve)); expect(started).toHaveLength(1);
  expect(c.store.getState().persistenceStatus).toBe('saving'); gate.release(); await c.whenIdle();
  expect(started).toHaveLength(3);
  expect(c.store.getState().persistenceStatus).toBe('idle');
  expect(JSON.parse(await fs.readFile(f.file, 'utf8'))).toEqual({ version: 1, locale: 'kk', theme: 'dark' });
 });
 it('reports a real write failure and retries the latest selection', async () => {
  const f = await fixture(saved()), c = createPreferencesController({ storage: f.storage }); await c.hydrate();
  await fs.rename(f.file, path.join(f.dir, 'original.json')); await fs.mkdir(f.file);
  c.store.getState().setLocale('kk'); await c.whenIdle();
  expect(c.store.getState()).toMatchObject({ locale: 'kk', theme: 'dark', persistenceStatus: 'save-error' });
  await fs.rename(f.file, path.join(f.dir, 'blocked-directory'));
  await c.store.getState().retryPersistence();
  expect(c.store.getState().persistenceStatus).toBe('idle');
  expect(JSON.parse(await fs.readFile(f.file, 'utf8'))).toEqual({ version: 1, locale: 'kk', theme: 'dark' });
 });
 it('does not clobber unread settings after read failure, and merges changes on retry', async () => {
  const f = await fixture(); await fs.mkdir(f.file);
  const gate = waitGate(), entered = waitGate(); let delayed = false;
  const c = createPreferencesController({ storage: { ...f.storage, read: async () => { if (delayed) { entered.release(); await gate.promise; } return f.storage.read(); } } }); await c.hydrate();
  expect(c.store.getState()).toMatchObject({ locale: 'ru', theme: 'system', hydrated: true, persistenceStatus: 'read-error' });
  c.store.getState().setLocale('kk'); await c.whenIdle(); expect(f.counts().writes).toBe(0);
  await fs.rename(f.file, path.join(f.dir, 'unread-directory')); await fs.writeFile(f.file, saved('en', 'dark'));
  delayed = true;
  const retries = [c.store.getState().retryPersistence(), c.store.getState().retryPersistence()];
  await entered.promise;
  let finished = false; const idle = c.whenIdle().then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve)); expect(finished).toBe(false);
  gate.release(); await Promise.all([...retries, idle]);
  expect(f.counts().reads).toBe(2); // One failed read, one shared retry.
  expect(c.store.getState()).toMatchObject({ locale: 'kk', theme: 'dark', persistenceStatus: 'idle' });
  expect(JSON.parse(await fs.readFile(f.file, 'utf8'))).toEqual({ version: 1, locale: 'kk', theme: 'dark' });
 });
});
