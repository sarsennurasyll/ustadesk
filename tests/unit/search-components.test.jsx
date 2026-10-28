import { createElement, useState } from 'react';
import { create, act } from 'react-test-renderer';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { CanceledError } from 'axios';
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: 'Modal', ScrollView: 'ScrollView', Platform: { OS: 'android' }, useColorScheme: () => 'light', Keyboard: { dismiss: vi.fn() }, BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) } }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('expo-secure-store', () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 7, getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-camera', () => ({ CameraView: 'CameraView', useCameraPermissions: () => [{ granted: true }, async () => ({ granted: true })] }));
vi.mock('expo-router', async () => { const { useEffect } = await import('react'); return { useFocusEffect: callback => useEffect(callback, [callback]) }; });
import { GlobalSearch } from '../../apps/mobile/src/search/screen.jsx';
import { BackHandler } from 'react-native';
import { api } from '../../apps/mobile/src/api/client.js';
import { session, queryClient } from '../../apps/mobile/src/auth/runtime.js';
import { usePreferences } from '../../apps/mobile/src/preferences.js';
const identity = { user: { id: 'user' }, organization: { id: 'tenant' }, membership: { id: 'member', role: 'OWNER' } };
const repair = { id: 'repair', number: 'UST-2026-000142', status: 'ACCEPTED', customer: { name: 'Synthetic Customer', phone: '+12025550142' }, device: { manufacturer: 'Synthetic', model: 'Phone' } };
const result = { repairs: [repair], customers: [], devices: [] };
const originalAdapter = api.defaults.adapter, originalAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let tree, requests, network, opened, closed;
const response = (config, data) => ({ config, data: { data }, headers: {}, status: 200, statusText: 'OK' });
function Harness({ initial = '', actor = identity }) {
 const [value, setValue] = useState(initial);
 return createElement(QueryClientProvider, { client: queryClient }, createElement(GlobalSearch, { identity: actor, value, onChange: setValue, onClose: closed, onOpenRepair: opened }));
}
const field = () => tree.root.findByType('TextInput');
const button = id => tree.root.findAllByType('Pressable').find(node => node.props.testID === id);
async function tick(ms) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); await Promise.resolve(); await vi.advanceTimersByTimeAsync(1); }); }
beforeEach(async () => {
 vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); requests = []; opened = vi.fn(); closed = vi.fn(); BackHandler.addEventListener.mockClear();
 usePreferences.setState({ locale: 'ru', theme: 'light' }); onlineManager.setOnline(true);
 network = async config => response(config, result);
 // Only HTTP/native storage/camera boundaries are isolated. Session, Axios,
 // Query, screen, CRM history, scanner, SearchField and UI kit are real modules.
 api.defaults.adapter = async config => {
  if (config.url === '/api/v1/auth/login') return response(config, { ...identity, accessToken: 'placeholder-access', refreshToken: 'placeholder-refresh' });
  if (config.url === '/api/v1/auth/logout') return response(config, {});
  requests.push(config); return network(config);
 };
 await session.login('login', {});
});
afterEach(async () => {
 if (tree) { await act(async () => tree.unmount()); tree = null; }
 onlineManager.setOnline(true); await session.logout(); queryClient.clear(); api.defaults.adapter = originalAdapter; vi.useRealTimers();
});
afterAll(() => { if (originalAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT; else globalThis.IS_REACT_ACT_ENVIRONMENT = originalAct; });
it('debounces real controlled input for300ms, renders results and opens the selected repair', async () => {
 await act(async () => { tree = create(createElement(Harness)); });
 await act(async () => field().props.onChangeText('old'));
 await tick(250); expect(requests).toHaveLength(0);
 await act(async () => field().props.onChangeText('0142'));
 await tick(298); expect(requests).toHaveLength(0);
 await tick(2); expect(requests).toHaveLength(1);
 expect(new URL(requests[0].url, 'http://example.test').searchParams.get('q')).toBe('0142');
 await tick(2); // Query's actual notify timeout follows the async Axios completion.
 expect(button('search-repair-repair')).toBeTruthy();
 await act(async () => button('search-repair-repair').props.onPress()); expect(opened).toHaveBeenCalledWith('repair');
});
it('aborts the previous Axios request on new input and the current one on unmount', async () => {
 network = config => new Promise((resolve, reject) => config.signal.addEventListener('abort', () => reject(new CanceledError()), { once: true }));
 await act(async () => { tree = create(createElement(Harness, { initial: '0142' })); }); await tick(301);
 expect(requests).toHaveLength(1); expect(requests[0].signal.aborted).toBe(false);
 await act(async () => field().props.onChangeText('0143'));
 expect(requests[0].signal.aborted).toBe(true);
 await tick(301); expect(requests).toHaveLength(2);
 await act(async () => tree.unmount()); tree = null;
 expect(requests[1].signal.aborted).toBe(true); expect(opened).not.toHaveBeenCalled();
});
it('renders offline, bounded failure/retry and empty states without exposing transport errors', async () => {
 onlineManager.setOnline(false);
 await act(async () => { tree = create(createElement(Harness, { initial: '0142' })); }); await tick(301);
 expect(requests).toHaveLength(0); expect(JSON.stringify(tree.toJSON())).toContain('Ожидание сети');
 network = async () => { throw new Error('placeholder-private-transport-error'); };
 await act(async () => onlineManager.setOnline(true)); await tick(2200);
 expect(JSON.stringify(tree.toJSON())).toContain('Не удалось подключиться');
 expect(JSON.stringify(tree.toJSON())).not.toContain('placeholder-private-transport-error');
 network = async config => response(config, { repairs: [], customers: [], devices: [] });
 const retry = tree.root.findAllByType('Pressable').find(node => node.findAllByType('Text').some(text => text.props.children === 'Повторить'));
 await act(async () => retry.props.onPress()); await tick(2);
 expect(JSON.stringify(tree.toJSON())).toContain('Совпадений не найдено');
});
it('uses the real scanner to resolve a staff locator once under duplicate native frames', async () => {
 const id = '00000000-0000-4000-8000-000000000001', pending = Promise.withResolvers();
 network = () => pending.promise;
 await act(async () => { tree = create(createElement(Harness)); });
 await act(async () => button('document-scan-open').props.onPress());
 const camera = tree.root.findByType('CameraView');
 let first;
 await act(async () => { first = camera.props.onBarcodeScanned({ data: 'ustadesk:document:' + id }); camera.props.onBarcodeScanned({ data: 'ustadesk:document:' + id }); });
 expect(requests).toHaveLength(1); expect(requests[0].url).toBe('/api/v1/documents/' + id);
 await act(async () => { pending.resolve(response(requests[0], { id, repairOrderId: 'repair', type: 'INTAKE', locale: 'ru', createdAt: '2026-01-01T00:00:00Z' })); await first; });
 expect(opened).toHaveBeenCalledOnce(); expect(opened).toHaveBeenCalledWith('repair');
});
it('cancels the scanner HTTP request on unmount and ignores its late response', async () => {
 const pending = Promise.withResolvers(), id = '00000000-0000-4000-8000-000000000001';
 network = () => pending.promise;
 await act(async () => { tree = create(createElement(Harness)); });
 await act(async () => button('document-scan-open').props.onPress());
 let scan;
 await act(async () => { scan = tree.root.findByType('CameraView').props.onBarcodeScanned({ data: 'ustadesk:document:' + id }); });
 expect(requests).toHaveLength(1); expect(requests[0].signal.aborted).toBe(false);
 await act(async () => tree.unmount()); tree = null;
 expect(requests[0].signal.aborted).toBe(true);
 await act(async () => { pending.resolve(response(requests[0], { id, repairOrderId: 'repair' })); await scan; });
 expect(opened).not.toHaveBeenCalled();
});
it('rejects a public tracking QR at the native scanner boundary without any HTTP request', async () => {
 await act(async () => { tree = create(createElement(Harness)); });
 await act(async () => button('document-scan-open').props.onPress());
 await act(async () => tree.root.findByType('CameraView').props.onBarcodeScanned({ data: 'https://portal.example.test/tracking/' + 'a'.repeat(64) }));
 expect(requests).toHaveLength(0); expect(opened).not.toHaveBeenCalled();
 expect(JSON.stringify(tree.toJSON())).toContain('Это не QR документа UstaDesk');
 expect(button('document-scan-open')).toBeTruthy();
});
it('closes search through the existing focus-aware native Back action and removes its listener on unmount', async () => {
 await act(async () => { tree = create(createElement(Harness)); });
 expect(BackHandler.addEventListener).toHaveBeenCalledOnce();
 const [event, handler] = BackHandler.addEventListener.mock.calls[0];
 expect(event).toBe('hardwareBackPress');
 await act(async () => { expect(handler()).toBe(true); });
 expect(closed).toHaveBeenCalledOnce();
 const listener = BackHandler.addEventListener.mock.results[0].value;
 await act(async () => tree.unmount()); tree = null;
 expect(listener.remove).toHaveBeenCalledOnce();
});
it('retains localized themed controls and hides CRM/scanner controls for the technician', async () => {
 for (const locale of ['ru', 'kk', 'en']) for (const theme of ['light', 'dark']) {
  await act(async () => { usePreferences.setState({ locale, theme }); tree = create(createElement(Harness, { actor: { ...identity, membership: { id: 'tech', role: 'TECHNICIAN' } } })); });
  expect(field().props.accessibilityLabel).toBeTruthy(); expect(typeof field().props.style.color).toBe('string');
  expect(button('document-scan-open')).toBeUndefined(); expect(button('global-search-close').props.accessibilityRole).toBe('button');
  await act(async () => tree.unmount()); tree = null;
 }
});
