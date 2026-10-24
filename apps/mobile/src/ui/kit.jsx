import { useEffect, useRef } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePreferences, translate } from '../preferences.js';
import { palettes, resolveTheme } from './theme.js';
import { formatMoney, formatDateTime, formatCalendarDate, documentLabel } from '@ustadesk/shared/presentation';
export function useUI() {
  const { locale, theme } = usePreferences();
  const mode = resolveTheme(theme, useColorScheme());
  return { colors: palettes[mode], mode, locale, t: (key) => translate(locale, key), money: value => formatMoney(value, locale), date: value => formatDateTime(value, locale), calendarDate: value => formatCalendarDate(value, locale), documentName: (type, language) => documentLabel(type, language, locale) };
}
export function Label({ children, muted = false, ...props }) {
  const { colors } = useUI();
  return <Text {...props} style={{ color: muted ? colors.muted : colors.text, fontSize: 16, lineHeight: 24 }}>{children}</Text>;
}
export function PreferencesFeedback() {
  const { persistenceStatus, retryPersistence } = usePreferences();
  const { t } = useUI();
  if (!['read-error', 'save-error'].includes(persistenceStatus)) return null;
  return <View accessibilityLiveRegion="polite"><Label>{t(persistenceStatus === 'read-error' ? 'preferencesReadError' : 'preferencesSaveError')}</Label><Button onPress={retryPersistence}>{t('retry')}</Button></View>;
}
export function Button({ children, onPress, selected = false, disabled = false, variant = 'outline', style, testID, accessibilityLabel, expanded }) {
  const { colors, mode } = useUI();
  const primary = variant === 'primary';
  return <Pressable testID={testID} accessibilityLabel={accessibilityLabel} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected, disabled, expanded }} onPress={onPress} style={[{ opacity: disabled ? 0.5 : 1, minHeight: 48, padding: 12, borderWidth: selected ? 2 : 1, borderColor: primary || selected ? colors.primary : colors.border, backgroundColor: primary ? colors.primary : colors.surface, borderRadius: 10, marginVertical: 4 }, style]}><Text style={{ color: primary ? mode === 'dark' ? colors.background : '#FFFFFF' : colors.text, fontSize: 16, lineHeight: 24 }}>{children}</Text></Pressable>;
}
export function Screen({ children, refreshControl, header, safeArea = false, keyboardAvoiding = false, scrollKey }) {
  const { colors } = useUI();
  const scroll = useRef(null);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [scrollKey]);
  return <SafeAreaView edges={safeArea ? ['top', 'bottom', 'left', 'right'] : ['left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}>
    <KeyboardAvoidingView enabled={keyboardAvoiding} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
      {header && <View style={{ paddingHorizontal: 20, paddingVertical: 8, gap: 8, backgroundColor: colors.surface, borderBottomColor: colors.border, borderBottomWidth: 1 }}>{header}</View>}
      <ScrollView ref={scroll} testID="screen-scroll" style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 16 }} refreshControl={refreshControl} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets={!keyboardAvoiding}>{children}</ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
export function Sheet({ visible, title, onClose, children }) {
  const { colors, t } = useUI();
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, justifyContent: 'flex-end' }}>
      <Pressable accessible={false} onPress={onClose} style={{ position: 'absolute', inset: 0, backgroundColor: '#00000088' }} />
      <SafeAreaView edges={['bottom', 'left', 'right']} accessibilityViewIsModal style={{ maxHeight: '85%', backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16 }}>
        <Label accessibilityRole="header">{title}</Label><Button onPress={onClose}>{t('close')}</Button>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>{children}</ScrollView>
      </SafeAreaView>
    </View>
  </Modal>;
}
export function State({ kind, onRetry }) {
  const { t, colors } = useUI();
  return <View accessibilityLiveRegion="polite" style={{ backgroundColor: colors.surface, padding: 20, borderRadius: 12, gap: 12 }}>
    {kind === 'loading' && <ActivityIndicator color={colors.primary} accessibilityLabel={t('loading')} />}
    <Label>{t(kind)}</Label>
    {['error', 'cachedError', 'offline'].includes(kind) && onRetry && <Button onPress={onRetry}>{t('retry')}</Button>}
  </View>;
}
export function ShellScreen() { const { t } = useUI(); return <Screen><State kind="empty" /><Label muted>{t('shell')}</Label></Screen>; }
