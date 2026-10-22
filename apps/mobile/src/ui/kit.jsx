import { ActivityIndicator, Pressable, ScrollView, Text, View, useColorScheme } from 'react-native';
import { usePreferences, translate } from '../preferences.js';
import { palettes, resolveTheme } from './theme.js';
export function useUI() {
  const { locale, theme } = usePreferences();
  const mode = resolveTheme(theme, useColorScheme());
  return { colors: palettes[mode], mode, t: (key) => translate(locale, key) };
}
export function Label({ children, muted = false }) {
  const { colors } = useUI();
  return <Text style={{ color: muted ? colors.muted : colors.text, fontSize: 16, lineHeight: 24 }}>{children}</Text>;
}
export function Button({ children, onPress, selected = false, disabled = false }) {
  const { colors } = useUI();
  return <Pressable disabled={disabled} accessibilityRole="button" accessibilityState={{ selected, disabled }} onPress={onPress} style={{ opacity: disabled ? 0.5 : 1, minHeight: 48, padding: 12, borderWidth: selected ? 2 : 1, borderColor: selected ? colors.primary : colors.border, borderRadius: 10, marginVertical: 4 }}><Label>{children}</Label></Pressable>;
}
export function Screen({ children, refreshControl }) {
  const { colors } = useUI();
  return <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={{ padding: 20, gap: 16 }} refreshControl={refreshControl}>{children}</ScrollView>;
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
