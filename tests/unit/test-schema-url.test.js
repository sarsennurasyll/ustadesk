import { expect, it } from 'vitest';
import { isolatedTestUrl } from '../integration/test-schema-url.js';

it('generates fresh schemas while preserving the dedicated database and connection options', () => {
  const original = 'postgresql://synthetic@127.0.0.1:5432/ustadesk_test?schema=public&connection_limit=3';
  const first = new URL(isolatedTestUrl(original)), second = new URL(isolatedTestUrl(original));
  expect(first.pathname).toBe('/ustadesk_test');
  expect(first.host).toBe('127.0.0.1:5432');
  expect(first.searchParams.get('connection_limit')).toBe('3');
  expect(first.searchParams.get('schema')).toMatch(/^test_run_[a-f0-9]{32}$/);
  expect(second.searchParams.get('schema')).not.toBe(first.searchParams.get('schema'));
  expect(new URL(original).searchParams.get('schema')).toBe('public');
});

it('rejects development, external and non-PostgreSQL destinations', () => {
  for (const value of ['postgresql://localhost/ustadesk_dev', 'postgresql://example.test/ustadesk_test',
    'https://localhost/ustadesk_test', 'postgresql://localhost/other', 'invalid']) {
    expect(() => isolatedTestUrl(value)).toThrow();
  }
});
