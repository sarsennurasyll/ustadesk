import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { it, expect } from 'vitest';

// Exercise the installed Router's real codecs, including its actual workspace
// resolution; these checks do not substitute a project-local URL implementation.
const mobile = createRequire(new URL('../../apps/mobile/package.json', import.meta.url));
const urls = mobile('expo-router/build/utils/url');
const { stringifySearchParams } = mobile('expo-router/build/utils/queryParams');

it('preserves valid multilingual route values, literal plus, repeated parameters and hash boundaries', () => {
 const parsed = urls.parseUrlUsingCustomBase('/repairs/order?name=%D2%B0%D1%81%D1%82%D0%B0&tag=a%2Bb&tag=two+words#section');
 expect(parsed.pathname).toBe('/repairs/order');
 expect(parsed.searchParams.get('name')).toBe('Ұста');
 expect(parsed.searchParams.getAll('tag')).toEqual(['a+b', 'two words']);
 expect(parsed.hash).toBe('#section');
 expect(urls.safeDecodeURIComponent('%D0%A0%D0%B5%D0%BC%D0%BE%D0%BD%D1%82')).toBe('Ремонт');
});

it('round-trips the Router parameter serializer without losing arrays, empty values or Unicode', () => {
 const query = stringifySearchParams({ tag: ['a+b', 'two words', null, undefined], note: 'Жөндеу 🛠', empty: '', optional: undefined, nil: null });
 const parsed = urls.parseUrlUsingCustomBase('/orders?' + query);
 expect(parsed.searchParams.getAll('tag')).toEqual(['a+b', 'two words', '']);
 expect(parsed.searchParams.get('note')).toBe('Жөндеу 🛠');
 expect(parsed.searchParams.get('empty')).toBe('');
 expect(parsed.searchParams.get('nil')).toBe('');
 expect(parsed.searchParams.has('optional')).toBe(false);
});

it('distinguishes an external link from an internal route containing a URL parameter', () => {
 expect(urls.shouldLinkExternally('/repairs?returnTo=https://example.test')).toBe(false);
 expect(urls.shouldLinkExternally('./repairs/https://example.test')).toBe(false);
 expect(urls.shouldLinkExternally('https://example.test/repair')).toBe(true);
 expect(urls.shouldLinkExternally('//example.test/repair')).toBe(true);
 expect(urls.safeDecodeURIComponent('%E0%A4%A')).toBe('%E0%A4%A');
 expect(urls.safeDecodeURIComponent(null)).toBeNull();
});

it('handles adversarial malformed percent sequences through real Router codecs in a bounded process', () => {
 const script = `
  const assert = require('node:assert/strict');
  const urls = require(${JSON.stringify(mobile.resolve('expo-router/build/utils/url'))});
  const { stringifySearchParams } = require(${JSON.stringify(mobile.resolve('expo-router/build/utils/queryParams'))});
  for (const n of [2048,8192,32768]) {
   const malformed = '%C0'.repeat(n);
   assert.equal(urls.safeDecodeURIComponent(malformed),malformed);
   assert.equal(urls.parseUrlUsingCustomBase('/login?q='+malformed).searchParams.get('q'),'\uFFFD'.repeat(n));
   const encoded = stringifySearchParams({q:malformed});
   assert.equal(urls.parseUrlUsingCustomBase('/login?'+encoded).searchParams.get('q'),malformed);
  }
  process.stdout.write(JSON.stringify({cases:3,complete:true}));
 `;
 const result = spawnSync(process.execPath, ['--max-old-space-size=64', '-e', script], { encoding: 'utf8', timeout: 2000 });
 expect(result.error).toBeUndefined();
 expect(result.signal).toBeNull();
 expect(result.status).toBe(0);
 expect(JSON.parse(result.stdout)).toEqual({ cases: 3, complete: true });
});
