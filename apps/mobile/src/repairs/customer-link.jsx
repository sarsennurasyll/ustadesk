import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { View } from 'react-native';
import { session } from '../auth/runtime.js';
import { Button, Label, useUI } from '../ui/kit.jsx';
import { ShareLink } from '../ui/ShareLink.jsx';
import { publicShareUrl } from '../ui/sharing.js';

export function CustomerLink({ order, organizationName, initialTracking }) {
 const { t } = useUI();
 const [link, setLink] = useState(initialTracking);
 const inFlight = useRef(false), mounted = useRef(true);
 useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
 const rotation = useMutation({ mutationFn: async () => {
  const result = (await session.request({ method: 'post', url: '/api/v1/repairs/' + order.id + '/tracking-links/rotate', data: {} })).data.data;
  const url = publicShareUrl(result.url);
  if (mounted.current) setLink({ url });
  // Mutation cache stores no raw capability; only this card owns the URL.
 }, onSettled: () => { inFlight.current = false; }, retry: false, networkMode: 'always' });
 const rotate = () => { if (!inFlight.current) { inFlight.current = true; rotation.mutate(); } };
 return <View testID="customer-link">
  <Label>{t('clientLink')}</Label>
  {link && <ShareLink key={link.url} url={link.url} phone={order.customer?.phone} organizationName={organizationName} orderNumber={order.number} device={order.device} />}
  <Label muted>{t('clientLinkRotationHint')}</Label>
  <Button testID="customer-link-rotate" disabled={rotation.isPending} onPress={rotate}>{t(rotation.isPending ? 'loading' : link ? 'replaceClientLink' : 'createClientLink')}</Button>
  {rotation.isPaused && <Label>{t('offline')}</Label>}
  {rotation.isError && <Label accessibilityLiveRegion="polite">{t('clientLinkError')}</Label>}
 </View>;
}
