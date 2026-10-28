import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { beforeAll, expect, it } from 'vitest';
const root = fileURLToPath(new URL('../../', import.meta.url));
const mobile = createRequire(new URL('../../apps/mobile/package.json', import.meta.url));
let config;
beforeAll(() => {
 const result = spawnSync(process.execPath, [mobile.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'], {
  cwd: root + 'apps/mobile', encoding: 'utf8', timeout: 30000,
  env: { ...process.env, EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1', CI: '1', TMPDIR: root + '.local/tmp', __UNSAFE_EXPO_HOME_DIRECTORY: root + '.local/cache/expo-sharing-tests', EXPO_PUBLIC_API_URL: 'http://127.0.0.1:3104' },
 });
 expect(result.status).toBe(0); config = JSON.parse(result.stdout);
}, 30000);
it('compiles WhatsApp availability visibility into real native manifests without adding incoming handlers or sending permission', () => {
 const manifest = config._internal.modResults.android.manifest.manifest;
 const intents = (manifest.queries || []).flatMap(query => query.intent || []);
 const queries = intents.filter(intent => intent.action?.some(row => row.$?.['android:name'] === 'android.intent.action.VIEW') && intent.data?.some(row => row.$?.['android:scheme'] === 'whatsapp'));
 expect(queries).toHaveLength(1);
 const incoming = (manifest.application || []).flatMap(app => app.activity || []).flatMap(activity => activity['intent-filter'] || []).flatMap(intent => intent.data || []);
 expect(incoming.some(row => row.$?.['android:scheme'] === 'whatsapp')).toBe(false);
 expect((manifest['uses-permission'] || []).some(row => row.$?.['android:name'] === 'android.permission.SEND_SMS')).toBe(false);
 expect(config._internal.modResults.ios.infoPlist.LSApplicationQueriesSchemes).toContain('whatsapp');
});
it('uses the installed SDK clipboard version and keeps its optional native API out of the public server configuration', () => {
 expect(mobile('expo/bundledNativeModules.json')['expo-clipboard']).toBe('~58.0.4');
 expect(mobile('expo-clipboard/package.json').version).toBe('58.0.4');
 expect(config.extra?.SMTP_PASSWORD).toBeUndefined(); expect(config.extra?.S3_SECRET_ACCESS_KEY).toBeUndefined();
});
