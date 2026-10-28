import { createElement } from 'react';
import { create, act } from 'react-test-renderer';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', TextInput: 'TextInput', Switch: 'Switch', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: 'Modal', ScrollView: 'ScrollView', Platform: { OS: 'android' }, useColorScheme: () => 'light', Linking: { canOpenURL: vi.fn(), openURL: vi.fn() }, Share: { share: vi.fn(), dismissedAction: 'dismissedAction' } }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('expo-secure-store', () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 7, getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
import { Linking, Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Approvals } from '../../apps/mobile/src/repairs/approvals.jsx';
import { api } from '../../apps/mobile/src/api/client.js';
import { session, queryClient } from '../../apps/mobile/src/auth/runtime.js';
import { usePreferences } from '../../apps/mobile/src/preferences.js';
const identity = { user: { id: 'user' }, organization: { id: 'tenant', name: 'Synthetic Workshop' }, membership: { id: 'member', role: 'OWNER' } };
const order = { id: 'repair', number: 'UST-2026-000142', status: 'AWAITING_APPROVAL', customer: { phone: '+12025550199' }, device: { manufacturer: 'Synthetic', model: 'Phone', notes: 'PRIVATE-NOTE' } };
const estimate = { id: 'estimate', version: 1, expiresAt: new Date(Date.now() + 86400000).toISOString() };
const id = '00000000-0000-4000-8000-000000000001', url = 'https://portal.example.test/approval/' + id + '#' + 'a'.repeat(64);
const issued = { id, estimateId: estimate.id, version: 1, expiresAt: estimate.expiresAt, createdAt: new Date().toISOString(), revokedAt: null, decidedAt: null, decision: null, url, token: 'a'.repeat(64) };
const originalAdapter = api.defaults.adapter, originalAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let tree, writes, rows, rejectIssue;
const button = name => tree.root.findAllByType('Pressable').find(node => node.props.testID === name);
const response = (config, data) => ({ config, data: { data }, headers: {}, status: 200, statusText: 'OK' });
const tick = async () => act(async () => { await vi.advanceTimersByTimeAsync(10); });
const mount = async (actor = identity) => { await act(async () => { tree = create(createElement(QueryClientProvider, { client: queryClient }, createElement(Approvals, { org: 'tenant', identity: actor, order, estimate }))); }); await tick(); };
beforeEach(async () => {
 vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); vi.clearAllMocks(); writes = []; rows = []; rejectIssue = false;
 usePreferences.setState({ locale: 'ru', theme: 'light' });
 Linking.canOpenURL.mockResolvedValue(false); Share.share.mockResolvedValue({ action: 'dismissedAction' }); Clipboard.setStringAsync.mockResolvedValue(true);
 api.defaults.adapter = async config => {
  if (config.url === '/api/v1/auth/login') return response(config, { ...identity, accessToken: 'placeholder-access', refreshToken: 'placeholder-refresh' });
  if (config.url === '/api/v1/auth/logout') return response(config, {});
  if (config.method === 'post') {
   writes.push({ path: config.url, data: JSON.parse(config.data || '{}') });
   if (config.url.endsWith('/revoke')) { rows = [{ ...rows[0], revokedAt: new Date().toISOString() }]; return response(config, rows[0]); }
   if (rejectIssue) throw new Error('placeholder-private-transport-error');
   rows = [Object.fromEntries(Object.entries(issued).filter(([key]) => !['url', 'token'].includes(key)))]; return response(config, issued);
  }
  return response(config, { items: rows, pagination: { page: 1, pageSize: 20, total: rows.length } });
 };
 await session.login('login', {});
});
afterEach(async () => { if (tree) { await act(async () => tree.unmount()); tree = null; } await session.logout(); queryClient.clear(); api.defaults.adapter = originalAdapter; vi.useRealTimers(); });
afterAll(() => { if (originalAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT; else globalThis.IS_REACT_ACT_ENVIRONMENT = originalAct; });
it('issues through the real mutation and renders copy/share/WhatsApp for the actual approval capability', async () => {
 await mount(); expect(tree.root.findAllByType('Switch')).toHaveLength(0);
 await act(async () => button('issue-approval').props.onPress()); await tick();
 expect(writes[0].data).toMatchObject({ repairOrderId: order.id, estimateId: estimate.id, version: 1 });
 expect(writes[0].data).not.toHaveProperty('requiresIdentityVerification');
 expect(writes[0].data.requestId).toMatch(/^[a-f0-9-]{36}$/);
 expect(JSON.stringify(queryClient.getMutationCache().getAll().map(row => row.state.data))).not.toContain(issued.token);
 expect(JSON.stringify(tree.toJSON())).not.toContain('PRIVATE-NOTE');
 await act(async () => button('share-copy').props.onPress()); await tick();
 expect(Clipboard.setStringAsync).toHaveBeenCalledWith(url, { android: { isSensitive: true }, ios: { localOnly: true } });
 await act(async () => button('share-system').props.onPress()); await tick();
 expect(Share.share.mock.calls[0][0].message).toContain(url); expect(Share.share.mock.calls[0][0].message).toContain('не означает согласия');
 await act(async () => button('share-whatsapp').props.onPress()); await tick();
 expect(Share.share).toHaveBeenCalledTimes(2); expect(Linking.openURL).not.toHaveBeenCalled();
 for (const locale of ['ru', 'kk', 'en']) for (const theme of ['light', 'dark']) {
  await act(async () => { usePreferences.setState({ locale, theme }); button('share-language-' + locale).props.onPress(); });
  expect(button('share-copy').props.accessibilityRole).toBe('button');
  expect(tree.root.findAllByType('Text').every(node => typeof node.props.style.color === 'string')).toBe(true);
 }
 await act(async () => button('close-approval-link').props.onPress()); expect(button('share-copy')).toBeUndefined();
 expect(JSON.stringify(queryClient.getQueryCache().getAll().map(row => row.state.data))).not.toContain(issued.token);
});
it('keeps the same retry key after lost issue response and clears the local link on revoke and unmount', async () => {
 rejectIssue = true; await mount();
 await act(async () => button('issue-approval').props.onPress()); await tick();
 expect(button('share-copy')).toBeUndefined(); expect(JSON.stringify(tree.toJSON())).not.toContain('placeholder-private-transport-error');
 rejectIssue = false; await act(async () => button('issue-approval').props.onPress()); await tick();
 expect(writes).toHaveLength(2); expect(writes[1].data.requestId).toBe(writes[0].data.requestId);
 const revoke = tree.root.findAllByType('Pressable').find(node => node.findAllByType('Text').some(text => text.props.children === 'Отозвать доступ'));
 expect(revoke).toBeTruthy(); await act(async () => revoke.props.onPress()); await tick();
 expect(writes[2].path).toBe('/api/v1/approvals/' + id + '/revoke'); expect(button('share-copy')).toBeUndefined();
 await act(async () => tree.unmount()); tree = null; await mount(); expect(button('share-copy')).toBeUndefined();
});
it('does not offer issue or sharing controls to a technician', async () => {
 await mount({ ...identity, membership: { ...identity.membership, role: 'TECHNICIAN' } });
 expect(button('issue-approval')).toBeUndefined(); expect(button('share-copy')).toBeUndefined();
 expect(tree.root.findAllByType('Switch')).toHaveLength(0); expect(writes).toHaveLength(0);
});
