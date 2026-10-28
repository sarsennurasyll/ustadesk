import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Share, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Button, Label, useUI } from './kit.jsx';
import { localeLabels } from '../preferences.js';
import { createShareActions, customerTrackingMessage, publicShareUrl } from './sharing.js';

export function ShareLink({ url, phone, organizationName, orderNumber, device, buildMessage = customerTrackingMessage }) {
 const { t, locale } = useUI();
 const [language, setLanguage] = useState(locale), [busy, setBusy] = useState(false), [feedback, setFeedback] = useState(null);
 const mounted = useRef(true), inFlight = useRef(false);
 useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
 const actions = useMemo(() => createShareActions({ canOpenURL: target => Linking.canOpenURL(target), openURL: target => Linking.openURL(target),
  share: async data => { const result = await Share.share(data); return result.action === Share.dismissedAction ? 'dismissed' : 'shared'; },
  copy: value => Clipboard.setStringAsync(value, { android: { isSensitive: true }, ios: { localOnly: true } }), isActive: () => mounted.current }), []);
 let message;
 try { message = buildMessage({ locale: language, organizationName, orderNumber, device, url: publicShareUrl(url) }); }
 catch { return <Label>{t('clientLinkError')}</Label>; }
 const run = async action => {
  if (inFlight.current) return;
  inFlight.current = true; setBusy(true); setFeedback(null);
  try {
   const result = await action();
   if (mounted.current) setFeedback(({ copied: 'linkCopied', opened: 'whatsAppOpened', shared: 'shareActionSelected' })[result] || null);
  } catch { if (mounted.current) setFeedback('shareLinkError'); }
  finally { inFlight.current = false; if (mounted.current) setBusy(false); }
 };
 return <View testID="share-link">
  <Label>{t('shareMessageLanguage')}</Label>
  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>{Object.entries(localeLabels).map(([value, name]) => <Button key={value} testID={'share-language-' + value} selected={language === value} disabled={busy} onPress={() => setLanguage(value)}>{name}</Button>)}</View>
  <Label testID="share-link-preview" selectable>{message}</Label>
  <Button testID="share-whatsapp" disabled={busy} onPress={() => run(() => actions.whatsApp(phone, message))}>{t('sendToWhatsApp')}</Button>
  <Button testID="share-system" disabled={busy} onPress={() => run(() => actions.share(message))}>{t('shareLink')}</Button>
  <Button testID="share-copy" disabled={busy} onPress={() => run(() => actions.copy(url))}>{t('copyLink')}</Button>
  {busy && <Label>{t('loading')}</Label>}
  {feedback && <Label accessibilityLiveRegion="polite" testID="share-link-feedback">{t(feedback)}</Label>}
 </View>;
}
