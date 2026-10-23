import { usePreferences, localeLabels } from '../../src/preferences.js';
import { Button, Label, Screen, useUI } from '../../src/ui/kit.jsx';
import { AccessPanel } from '../../src/auth/access-panel.jsx';
import { DocumentScanner } from '../../src/repairs/document-scanner.jsx';
import { NotificationHistory } from '../../src/notifications/history.jsx';
export default function More() {
  const { locale, theme, setLocale, setTheme } = usePreferences();
  const { t } = useUI();
  return <Screen>
    <AccessPanel />
    <NotificationHistory />
    <DocumentScanner />
    <Label>{t('language')}</Label>
    {['ru', 'kk', 'en'].map((value) => <Button key={value} selected={locale === value} onPress={() => setLocale(value)}>{localeLabels[value]}</Button>)}
    <Label>{t('theme')}</Label>
    {['system', 'light', 'dark'].map((value) => <Button key={value} selected={theme === value} onPress={() => setTheme(value)}>{t(value)}</Button>)}
  </Screen>;
}
