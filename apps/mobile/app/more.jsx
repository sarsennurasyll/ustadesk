import { usePreferences, localeLabels } from '../src/preferences.js';
import { Button, Label, Screen, useUI } from '../src/ui/kit.jsx';
export default function More() {
  const { locale, theme, setLocale, setTheme } = usePreferences();
  const { t } = useUI();
  return <Screen>
    <Label>{t('language')}</Label>
    {['ru', 'kk', 'en'].map((value) => <Button key={value} selected={locale === value} onPress={() => setLocale(value)}>{localeLabels[value]}</Button>)}
    <Label>{t('theme')}</Label>
    {['system', 'light', 'dark'].map((value) => <Button key={value} selected={theme === value} onPress={() => setTheme(value)}>{t(value)}</Button>)}
  </Screen>;
}
