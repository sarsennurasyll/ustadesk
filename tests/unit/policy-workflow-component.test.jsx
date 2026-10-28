import { createElement } from 'react';
import { create, act } from 'react-test-renderer';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: 'Modal', ScrollView: 'ScrollView', Platform: { OS: 'android' }, useColorScheme: () => 'light', Alert: { alert: vi.fn() }, Keyboard: { dismiss: vi.fn() }, BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) }, Linking: { canOpenURL: vi.fn(), openURL: vi.fn() }, Share: { share: vi.fn() } }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('expo-secure-store', () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 7, getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock('expo-image-picker', () => ({ requestCameraPermissionsAsync: vi.fn(), requestMediaLibraryPermissionsAsync: vi.fn(), launchCameraAsync: vi.fn(), launchImageLibraryAsync: vi.fn() }));
vi.mock('expo-file-system', () => ({ File: class {} }));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('expo-camera', () => ({ CameraView: 'CameraView', useCameraPermissions: () => [{ granted: true }, vi.fn()] }));
vi.mock('expo-router', async () => { const { useEffect } = await import('react'); return { useFocusEffect: callback => useEffect(callback, [callback]) }; });
import { EstimateWorkflow } from '../../apps/mobile/src/repairs/estimate-workflow.jsx';
import Dashboard from '../../apps/mobile/src/repairs/dashboard.jsx';
import { api } from '../../apps/mobile/src/api/client.js';
import { session, queryClient } from '../../apps/mobile/src/auth/runtime.js';
import { usePreferences } from '../../apps/mobile/src/preferences.js';
const identity = { user: { id: 'user' }, organization: { id: 'tenant' }, membership: { id: 'member', role: 'OWNER' } };
const estimate = { id: 'estimate', version: 1, totalMinor: 12345, expiresAt: new Date(Date.now() + 86400000).toISOString() };
const base = { id: 'repair', customerId: 'customer', deviceId: 'device', status: 'AWAITING_APPROVAL', availableTransitions: [{ status: 'IN_REPAIR' }], approvalRequirement: { required: true, satisfied: true, source: 'STAFF_VERBAL' } };
const originalAdapter = api.defaults.adapter, originalAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let tree, writes, decision, pending;
const response = (config, data) => ({ config, data: { data }, headers: {}, status: 200, statusText: 'OK' });
const button = id => tree.root.findAllByType('Pressable').find(node => node.props.testID === id);
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(10); });
async function mount(order = base) { await act(async () => { tree = create(createElement(QueryClientProvider, { client: queryClient }, createElement(EstimateWorkflow, { org: 'tenant', order }))); }); await tick(); }
beforeEach(async () => {
 vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); writes = []; decision = 'REJECT'; pending = null;
 usePreferences.setState({ locale: 'ru', theme: 'light' });
 api.defaults.adapter = async config => {
  if (config.url === '/api/v1/auth/login') return response(config, { ...identity, accessToken: 'placeholder-access', refreshToken: 'placeholder-refresh' });
  if (config.url === '/api/v1/auth/logout') return response(config, {});
  if (config.method === 'post') { writes.push(JSON.parse(config.data)); return pending ? pending.promise : response(config, { status: 'IN_REPAIR' }); }
  const items = config.url.includes('/diagnostics') ? [{ outcome: 'REPAIRABLE' }] : config.url.includes('/estimates') ? [estimate] : [{ estimateId: estimate.id, version: 1, decision, decidedAt: '2026-10-28T12:00:00Z' }];
  return response(config, { items, pagination: { page: 1, pageSize: 20, total: items.length } });
 };
 await session.login('login', {});
});
afterEach(async () => { if (tree) { await act(async () => tree.unmount()); tree = null; } await session.logout(); queryClient.clear(); api.defaults.adapter = originalAdapter; vi.useRealTimers(); });
afterAll(() => { if (originalAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT; else globalThis.IS_REACT_ACT_ENVIRONMENT = originalAct; });
it('does not offer repair from stale cached approval when the current server preview blocks it', async () => {
 decision = 'APPROVE';
 await mount({ ...base, availableTransitions: [{ status: 'IN_REPAIR', blockedBy: 'APPROVAL_REQUIRED' }], approvalRequirement: { required: true, satisfied: false, source: null } });
 expect(button('workflow-transition-IN_REPAIR')).toBeUndefined(); expect(writes).toHaveLength(0);
});
it('renders staff verbal consent distinctly and submits one actual validated transition through Axios', async () => {
 await mount(); expect(JSON.stringify(tree.toJSON())).toContain('Сотрудник зафиксировал устное согласие');
 pending = Promise.withResolvers(); await act(async () => button('workflow-transition-IN_REPAIR').props.onPress()); await tick();
 expect(writes).toEqual([{ status: 'IN_REPAIR', expectedStatus: 'AWAITING_APPROVAL' }]);
 expect(button('workflow-transition-IN_REPAIR').props.disabled).toBe(true);
 await act(async () => { pending.resolve(response({ url: '/api/v1/repairs/repair/transitions' }, {})); }); await tick();
});
it('keeps the actual policy workflow controls and readable text in ru/kk/en and both themes', async () => {
 for (const locale of ['ru', 'kk', 'en']) for (const theme of ['light', 'dark']) {
  await act(async () => usePreferences.setState({ locale, theme })); await mount();
  expect(button('workflow-transition-IN_REPAIR').props.accessibilityRole).toBe('button');
  expect(JSON.stringify(tree.toJSON())).toContain(({ ru: 'Сотрудник', kk: 'Қызметкер', en: 'Staff' })[locale]);
  expect(tree.root.findAllByType('Text').every(node => typeof node.props.style.color === 'string')).toBe(true);
  await act(async () => tree.unmount()); tree = null;
 }
});
it('renders the actual dashboard staff-verbal audit event in every locale and theme', async () => {
 await session.logout();
 const priorAdapter = api.defaults.adapter;
 api.defaults.adapter = async config => {
  if (config.url === '/api/v1/auth/login') return response(config, { ...identity, membership: { ...identity.membership, role: 'TECHNICIAN' }, accessToken: 'placeholder-access', refreshToken: 'placeholder-refresh' });
  if (config.url.startsWith('/api/v1/repairs/dashboard')) return response(config, { active: 0, overdue: 0, counts: {}, chart: [], urgent: [], latestActions: [{ id: 'audit', createdAt: '2026-10-28T12:00:00Z', action: 'APPROVAL_MANUAL', actorName: 'Synthetic Operator' }] });
  return priorAdapter(config);
 };
 await session.login('login', {});
 for (const locale of ['ru', 'kk', 'en']) for (const theme of ['light', 'dark']) {
  await act(async () => { usePreferences.setState({ locale, theme }); tree = create(createElement(QueryClientProvider, { client: queryClient }, createElement(Dashboard))); }); await tick();
  const rendered = JSON.stringify(tree.toJSON()); expect(rendered).toContain('Synthetic Operator'); expect(rendered).not.toContain('APPROVAL_MANUAL');
  expect(rendered).toContain(({ ru: 'Устное согласие', kk: 'ауызша келісімді', en: 'verbal consent' })[locale]);
  await act(async () => tree.unmount()); tree = null;
 }
});

it('renders exact KZT and localized Almaty decision time in the actual workflow', async () => {
 for (const locale of ['ru', 'kk', 'en']) {
  await act(async () => usePreferences.setState({ locale })); await mount();
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain(locale === 'en' ? '123.45' : '123,45');
  expect(text).not.toContain('12345'); expect(text).not.toContain('2026-10-28T12:00:00Z');
  expect(text).toContain('17:00'); expect(text).toContain('GMT+5');
  await act(async () => tree.unmount()); tree = null;
 }
});
