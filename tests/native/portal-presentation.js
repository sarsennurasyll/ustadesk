/* global window */
// Real local API/PostgreSQL and Chromium; only a private synthetic native fixture.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { formatDateTime, formatMoney, documentLabel } from '@ustadesk/shared/presentation';
const { chromium } = createRequire(import.meta.url)('playwright');
const evidence = path.resolve(process.argv[2] ?? '');
assert.ok(evidence.startsWith(path.join(process.cwd(), '.local/tmp/')));
const fixture = JSON.parse(fs.readFileSync(path.join(evidence, 'fixture.json')));
assert.match(fixture.schema, /^test_run_[a-f0-9]{32}$/);
let actor;
async function call(method, endpoint, body, authenticated = true) {
 const response = await fetch('http://127.0.0.1:3104/api/v1' + endpoint, { method, headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: 'Bearer ' + actor.accessToken } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
 assert.ok(response.ok, 'Fixture HTTP status ' + response.status);
 return (await response.json()).data;
}
actor = await call('POST', '/auth/register', { email: `browser-${randomUUID()}@example.test`, password: 'placeholder-browser-password', name: 'Synthetic Browser', organizationName: 'Synthetic Browser Workshop' }, false);
const customer = await call('POST', '/customers', { name: 'Synthetic Browser Customer', phone: '+12025550197' });
const device = await call('POST', '/devices', { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Browser' });
const order = await call('POST', '/repairs', { customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic presentation browser', expectedAt: '2030-10-23T22:15:00Z', requestId: randomUUID() });
await call('POST', `/repairs/${order.id}/transitions`, { status: 'DIAGNOSIS' });
await call('POST', '/diagnostics', { repairOrderId: order.id, findings: 'Synthetic browser findings', outcome: 'REPAIRABLE' });
const estimate = await call('POST', '/estimates', { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Synthetic exact work', quantity: 3, unitPriceMinor: 1234 }], expiresAt: new Date(Date.now() + 86400000).toISOString(), requestId: randomUUID() });
await call('POST', `/repairs/${order.id}/transitions`, { status: 'AWAITING_APPROVAL' });
const document = await call('POST', '/documents', { repairOrderId: order.id, type: 'INTAKE', locale: 'ru', requestId: randomUUID() });
await call('PATCH', `/repairs/${order.id}/portal-files/documents/${document.id}`, { visible: true });
const tracking = await call('POST', `/repairs/${order.id}/tracking-links`, {});
const approval = await call('POST', '/approvals', { repairOrderId: order.id, estimateId: estimate.id, version: estimate.version, requestId: randomUUID() });
const results = [], errors = [];
const record = name => { results.push({ name, passed: true }); };
let server, browser;
try {
 server = await createServer({ configFile: false, root: path.resolve('apps/customer-web'), logLevel: 'silent', server: { host: '127.0.0.1', port: 4174, strictPort: true, proxy: { '/api': 'http://127.0.0.1:3104' } } });
 await server.listen();
 browser = await chromium.launchPersistentContext(path.join(evidence, 'chrome-profile'), { executablePath: process.env.CHROME_EXECUTABLE ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, chromiumSandbox: true, viewport: { width: 390, height: 844 } });
 const page = await browser.newPage();
 page.on('pageerror', () => errors.push('Uncaught browser error'));
 for (const width of [390, 1280]) {
  await page.setViewportSize({ width, height: 844 });
  for (const theme of ['light', 'dark']) {
   await page.emulateMedia({ colorScheme: theme });
   assert.equal(new URL(tracking.url).origin, 'http://127.0.0.1:4174');
   await page.goto(tracking.url);
   await page.locator('section h2').first().waitFor();
   for (const locale of ['ru', 'kk', 'en']) {
    await page.locator('header select').selectOption(locale);
    await page.waitForFunction(value => document.documentElement.lang === value, locale);
    const text = await page.locator('main').innerText();
    if (!text.includes(formatDateTime('2030-10-23T22:15:00Z', locale))) fs.writeFileSync(path.join(evidence, 'browser-date-difference.json'), JSON.stringify({ locale, expected: formatDateTime('2030-10-23T22:15:00Z', locale), rendered: await page.locator('section').nth(1).innerText() }));
    assert.ok(text.includes(formatDateTime('2030-10-23T22:15:00Z', locale)));
    assert.ok(text.includes(formatMoney('3702', locale)));
    assert.ok(text.includes(documentLabel('INTAKE', 'ru', locale)));
    assert.ok(!text.includes('2030-10-23T22:15:00Z') && !text.includes('INTAKE (ru)'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    record(`tracking locale=${locale} theme=${theme} width=${width}`);
    if (width === 390 && theme === 'light') await page.locator('section').nth(1).screenshot({ path: path.join(evidence, 'portal-date-' + locale + '.png') });
   }
  }
 }
 let decisionPosts = 0;
 page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/decision')) decisionPosts++; });
 await page.goto('http://127.0.0.1:4174' + approval.url);
 await page.locator('form').waitFor();
 for (const locale of ['ru', 'kk', 'en']) {
  await page.locator('header select').selectOption(locale);
  const text = await page.locator('section').innerText();
  assert.ok(text.includes(formatDateTime(estimate.expiresAt, locale)) && text.includes(formatMoney('3702', locale)));
  assert.equal(await page.locator('form button').isDisabled(), true);
  assert.equal(decisionPosts, 0); record('approval expiry and read-only view locale=' + locale);
 }
 await page.locator('input[type=checkbox]').check(); await page.locator('form button').click();
 await page.waitForFunction(() => !document.querySelector('form'));
 assert.equal(decisionPosts, 1);
 const history = await call('GET', `/repairs/${order.id}/approvals`);
 assert.equal(history.items[0].decision, 'APPROVE');
 assert.ok((await page.locator('section').innerText()).includes(formatDateTime(history.items[0].decidedAt, 'en')));
 await page.reload(); await page.locator('section').waitFor(); assert.equal(decisionPosts, 1);
 record('explicit decision stored once and localized on reload');
 assert.deepEqual(errors, []);
} finally {
 await browser?.close(); await server?.close();
 fs.writeFileSync(path.join(evidence, 'portal-presentation-results.json'), JSON.stringify({ results, errors }, null, 2));
}
console.log('PASS:', results.length, 'real browser checks; synthetic fixture, no capabilities in output');
