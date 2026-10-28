import { createElement } from 'react';
import { create, act } from 'react-test-renderer';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: 'Modal', ScrollView: 'ScrollView', Platform: { OS: 'android' }, useColorScheme: () => 'light',
 Linking: { canOpenURL: vi.fn(), openURL: vi.fn() }, Share: { share: vi.fn(), dismissedAction: 'dismissedAction' } }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
import { Linking, Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ShareLink } from '../../apps/mobile/src/ui/ShareLink.jsx';
import { usePreferences } from '../../apps/mobile/src/preferences.js';
const url = 'https://portal.example.test/tracking/' + 'a'.repeat(64);
const props = { url, phone: '+12025550199', organizationName: 'Synthetic Workshop', orderNumber: 'UST-2026-000142', device: { manufacturer: 'Synthetic', model: 'Phone', notes: 'PRIVATE-NOTE' } };
const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let tree;
const button = id => tree.root.findAllByType('Pressable').find(node => node.props.testID === id);
beforeEach(() => { vi.resetAllMocks(); usePreferences.setState({ locale: 'ru', theme: 'light' }); Linking.canOpenURL.mockResolvedValue(false); Share.share.mockResolvedValue({ action: 'dismissedAction' }); Clipboard.setStringAsync.mockResolvedValue(true); });
afterEach(async () => { if (tree) { await act(async () => tree.unmount()); tree = null; } });
afterAll(() => { if (previousAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT; else globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct; });
it('renders actual translated themed controls and routes unavailable WhatsApp to system Share', async () => {
 await act(async () => { tree = create(createElement(ShareLink, props)); });
 await act(async () => { await button('share-whatsapp').props.onPress(); });
 expect(Linking.canOpenURL).toHaveBeenCalledWith('whatsapp://send');
 expect(Linking.openURL).not.toHaveBeenCalled(); expect(Share.share).toHaveBeenCalledOnce();
 expect(Share.share.mock.calls[0][0].message).toContain(url);
 expect(JSON.stringify(tree.toJSON())).not.toContain('PRIVATE-NOTE');
 await act(async () => { button('share-language-kk').props.onPress(); });
 expect(JSON.stringify(tree.toJSON())).toContain('Жөндеу күйі');
});
it('prevents rapid duplicate copy actions and marks native clipboard contents private', async () => {
 const ready = Promise.withResolvers(); Clipboard.setStringAsync.mockReturnValue(ready.promise);
 await act(async () => { tree = create(createElement(ShareLink, props)); });
 await act(async () => { button('share-copy').props.onPress(); button('share-copy').props.onPress(); });
 expect(Clipboard.setStringAsync).toHaveBeenCalledOnce(); expect(button('share-system').props.disabled).toBe(true);
 expect(Clipboard.setStringAsync).toHaveBeenCalledWith(url, { android: { isSensitive: true }, ios: { localOnly: true } });
 await act(async () => { ready.resolve(true); await ready.promise; });
 expect(button('share-copy').props.disabled).toBe(false);
 expect(JSON.stringify(tree.toJSON())).toContain('Ссылка скопирована');
});
it('keeps all controls available for retry after a real native-boundary rejection and sanitizes feedback', async () => {
 Clipboard.setStringAsync.mockRejectedValue(new Error('placeholder-private-native-error'));
 await act(async () => { tree = create(createElement(ShareLink, props)); });
 await act(async () => { await button('share-copy').props.onPress(); });
 expect(button('share-copy').props.disabled).toBe(false);
 expect(JSON.stringify(tree.toJSON())).not.toContain('placeholder-private-native-error');
 expect(JSON.stringify(tree.toJSON())).toContain('Не удалось открыть действие');
 Clipboard.setStringAsync.mockResolvedValue(true);
 await act(async () => { await button('share-copy').props.onPress(); });
 expect(JSON.stringify(tree.toJSON())).toContain('Ссылка скопирована');
});
it('retains native base-button and text color semantics in ru/kk/en and light/dark themes', async () => {
 for (const locale of ['ru', 'kk', 'en']) for (const theme of ['light', 'dark']) {
  await act(async () => { usePreferences.setState({ locale, theme }); tree = create(createElement(ShareLink, props)); });
  expect(button('share-copy').props.accessibilityRole).toBe('button');
  expect(button('share-copy').props.accessibilityState.disabled).toBe(false);
  expect(tree.root.findAllByType('Text').every(node => typeof node.props.style.color === 'string')).toBe(true);
  await act(async () => tree.unmount()); tree = null;
 }
});
