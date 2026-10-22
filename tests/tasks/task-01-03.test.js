import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
import { testClient } from '../integration/database.js';
import { createApiClient, fetchHealth, apiBaseUrl } from '../../apps/mobile/src/api/client.js';
import { dictionaries, translate, usePreferences } from '../../apps/mobile/src/preferences.js';
import { palettes, resolveTheme } from '../../apps/mobile/src/ui/theme.js';
import { queryState } from '../../apps/mobile/src/ui/state.js';
const prisma = testClient();
let server;
let client;
beforeAll(async () => {
  server = createApp({ prisma, logger: createLogger('silent') }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  client = createApiClient(`http://127.0.0.1:${server.address().port}`);
});
afterAll(async () => { if (server) await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); });
afterEach(() => usePreferences.setState({ locale: 'ru', theme: 'system' }));
describe('01-03 mobile shell behavior', () => {
  it('defaults to Russian and switches all navigation translations', () => {
    expect(usePreferences.getState().locale).toBe('ru');
    for (const locale of ['ru', 'kk', 'en']) {
      expect(Object.keys(dictionaries[locale]).sort()).toEqual(Object.keys(dictionaries.ru).sort());
      usePreferences.getState().setLocale(locale);
      expect(usePreferences.getState().locale).toBe(locale);
      for (const key of Object.keys(dictionaries.ru)) expect(translate(locale, key)).toBeTypeOf('string');
    }
    expect(translate('kk', 'stock')).toBe('Қойма');
    expect(translate('en', 'orders')).toBe('Orders');
    expect(() => usePreferences.getState().setLocale('invalid')).toThrow();
    expect(translate('invalid', 'home')).toBe('Главная');
  });
  it('resolves system theme and explicit overrides', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('system', null)).toBe('light');
    usePreferences.getState().setTheme('light');
    expect(resolveTheme(usePreferences.getState().theme, 'dark')).toBe('light');
    expect(palettes.dark.background).not.toBe(palettes.light.background);
    expect(() => usePreferences.getState().setTheme('invalid')).toThrow();
  });
  it('distinguishes loading, empty, offline, errors and cached failures', () => {
    expect(queryState({ isPending: true })).toBe('loading');
    expect(queryState({ data: [] })).toBe('empty');
    expect(queryState({ isError: true })).toBe('error');
    expect(queryState({ isError: true, data: ['cached'] })).toBe('cachedError');
    expect(queryState({ isPending: true, fetchStatus: 'paused' })).toBe('offline');
    expect(queryState({ data: { status: 'ok' } })).toBe('ready');
  });
  it('uses the real mobile Axios client against Express and PostgreSQL', async () => {
    expect(await fetchHealth(client)).toEqual({ status: 'ok', database: 'ok' });
    await expect(client.get('/unavailable')).rejects.toMatchObject({ response: { status: 404, data: { error: { code: 'NOT_FOUND' } } } });
  });
  it('rejects unsafe API configuration and unreachable connections', async () => {
    expect(apiBaseUrl('http://10.0.2.2:3000/')).toBe('http://10.0.2.2:3000');
    for (const url of ['file:///secret', 'https://user:placeholder@localhost', 'https://localhost/path', 'https://localhost?token=placeholder']) expect(() => apiBaseUrl(url)).toThrow();
    await expect(fetchHealth(createApiClient('http://127.0.0.1:1'))).rejects.toThrow();
  });
});
