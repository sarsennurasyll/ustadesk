import { usePreferences, localeLabels } from '../../src/preferences.js';
import { Button, Label, PreferencesFeedback, Screen, useUI } from '../../src/ui/kit.jsx';
import { AccessPanel } from '../../src/auth/access-panel.jsx';
import { DocumentScanner } from '../../src/repairs/document-scanner.jsx';
import { NotificationHistory } from '../../src/notifications/history.jsx';
import { useSession } from '../../src/auth/runtime.js';
import { Panel, useBackAction, useSections } from '../../src/ui/sections.jsx';
function Preferences() {
  const { locale, theme, setLocale, setTheme } = usePreferences();
  const { t } = useUI();
  return <>
    <PreferencesFeedback />
    <Label>{t('language')}</Label>
    {['ru', 'kk', 'en'].map((value) => <Button key={value} selected={locale === value} onPress={() => setLocale(value)}>{localeLabels[value]}</Button>)}
    <Label>{t('theme')}</Label>
    {['system', 'light', 'dark'].map((value) => <Button key={value} selected={theme === value} onPress={() => setTheme(value)}>{t(value)}</Button>)}
  </>;
}
function MoreSections({ identity }) {
  const { t } = useUI();
  const navigation = useSections('menu');
  useBackAction(navigation.active !== 'menu', () => navigation.select('menu'));
  const sections = [{ id: 'account', label: 'accountAndAccess' }, { id: 'notifications', label: 'notificationHistory' }, { id: 'scanner', label: 'documentQrScan' }, { id: 'settings', label: 'settings' }];
  return <Screen scrollKey={navigation.active} header={navigation.active !== 'menu' && <><Button onPress={() => navigation.select('menu')}>{t('back')}</Button><Label accessibilityRole="header">{t(sections.find(section => section.id === navigation.active)?.label)}</Label></>}>
    <Panel id="menu" state={navigation}>
      <Label>{identity.user.name} · {identity.organization.name} · {t(identity.membership.role)}</Label>
      {sections.map(section => <Button key={section.id} testID={'more-' + section.id} onPress={() => navigation.select(section.id)}>{t(section.label)}</Button>)}
    </Panel>
    <Panel id="account" state={navigation}><AccessPanel /></Panel>
    <Panel id="notifications" state={navigation}><NotificationHistory /></Panel>
    <Panel id="scanner" state={navigation}>{navigation.active === 'scanner' && <DocumentScanner />}</Panel>
    <Panel id="settings" state={navigation}><Preferences /></Panel>
  </Screen>;
}
export default function More() {
  const { identity } = useSession();
  if (!identity) return null;
  return <MoreSections key={identity.organization.id + identity.membership.id + identity.membership.role} identity={identity} />;
}
