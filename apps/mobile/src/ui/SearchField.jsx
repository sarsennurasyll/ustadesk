import { useEffect } from 'react';
import { TextInput, View } from 'react-native';
import { Button, useUI } from './kit.jsx';
export function SearchField({ value, onChange, onSearch }) {
 const { t, colors } = useUI();
 useEffect(() => {
  const timer = setTimeout(() => onSearch(value.trim()), 300);
  return () => clearTimeout(timer);
 }, [value, onSearch]);
 const change = next => { onSearch(null); onChange(next); };
 return <View style={{ gap: 8 }}>
  <TextInput testID="global-search-field" accessibilityLabel={t('globalSearch')} placeholder={t('globalSearchHint')}
   placeholderTextColor={colors.muted} value={value} onChangeText={change} maxLength={200} autoCapitalize="none" autoCorrect={false}
   returnKeyType="search" onSubmitEditing={() => onSearch(value.trim())}
   style={{ minHeight: 48, padding: 12, fontSize: 16, color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: 10 }} />
  {!!value && <Button testID="global-search-clear" onPress={() => change('')}>{t('clearSearch')}</Button>}
 </View>;
}
