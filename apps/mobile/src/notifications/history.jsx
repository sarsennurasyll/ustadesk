import { useState } from 'react';
import { View, Linking } from 'react-native';
import { notificationWhatsAppSchema } from '@ustadesk/shared';
import { AuthForm } from '../auth/form.jsx';
import { useQuery, useMutation } from '@tanstack/react-query';
import { session, useSession } from '../auth/runtime.js';
import { usePreferences } from '../preferences.js';
import { Button, Label, State, useUI } from '../ui/kit.jsx';

function WhatsAppLink({ id, locale }) {
 const [open, setOpen] = useState(false);
 const { t } = useUI();
 return <>
  <Button onPress={() => setOpen(!open)}>{t('notificationWhatsApp')}</Button>
  {open && <AuthForm schema={notificationWhatsAppSchema.pick({ phone: true })} fields={['phone']} submit="notificationWhatsApp" onSubmit={async ({ phone }) => {
   const response = await session.request({ method: 'post', url: `/api/v1/notifications/${id}/whatsapp`, data: { phone, locale } });
   await Linking.openURL(response.data.data.url);
  }} />}
 </>;
}

export function NotificationHistory() {
 const { identity } = useSession();
 const { locale } = usePreferences();
 const { t } = useUI();
 const [page, setPage] = useState(1);
 const org = identity?.organization.id, member = identity?.membership.id;
 const query = useQuery({ queryKey: ['notifications', org, member, page], enabled: !!member,
  queryFn: async ({ signal }) => (await session.request({ url: `/api/v1/notifications?page=${page}&pageSize=20`, signal })).data.data });
 const settings = useQuery({ queryKey: ['notification-settings', org], enabled: !!org,
  queryFn: async ({ signal }) => (await session.request({ url: `/api/v1/organizations/${org}/settings`, signal })).data.data });
 const update = useMutation({ mutationFn: async field => {
  const { locale, timeZone } = settings.data;
  await session.request({ method: 'patch', url: `/api/v1/organizations/${org}/settings`, data: { locale, timeZone, [field]: !settings.data[field] } });
 }, onSuccess: () => settings.refetch() });
 if (!identity) return null;
 return <>
  <Label>{t('notificationHistory')}</Label>
  {identity.membership.role === 'OWNER' && <>
   {settings.isPending && <State kind={settings.fetchStatus === 'paused' ? 'offline' : 'loading'} />}
   {settings.isError && <State kind="error" onRetry={() => settings.refetch()} />}
   {settings.data && ['notificationEmail', 'notificationPush'].map(field => <Button key={field} selected={settings.data[field]} disabled={update.isPending || update.isPaused} onPress={() => update.mutate(field)}>{t(field)} · {t(settings.data[field] ? 'active' : 'inactive')}</Button>)}
   {(update.isPaused || settings.fetchStatus === 'paused') && <State kind="offline" />}
   {update.isError && <State kind="error" />}
  </>}
  <Label muted>{t('notificationLocalOnly')}</Label>
  {query.isPending && <State kind={query.fetchStatus === 'paused' ? 'offline' : 'loading'} />}
  {query.fetchStatus === 'paused' && !query.isPending && <State kind="offline" />}
  {query.isError && <State kind={query.data ? 'cachedError' : 'error'} onRetry={() => query.refetch()} />}
  {query.data?.items.length === 0 && <State kind="empty" />}
  {query.data?.items.map(item => <View key={item.id}>
   <Label>{item.messages[locale].subject}</Label>
   <Label muted>{new Date(item.createdAt).toLocaleString(locale)} · {t('notificationState' + item.state)}</Label>
   {item.channels.map(channel => <View key={channel.channel}>
    <Label>{channel.channel} · {t('notificationState' + (channel.state === 'DELIVERED' ? 'MAIL_DELIVERED' : channel.state))} · {channel.attempts}</Label>
    {channel.history.map((attempt, i) => <Label muted key={i}>{attempt.number} · {t('notificationState' + (attempt.state === 'DELIVERED' ? 'MAIL_DELIVERED' : attempt.state))}{attempt.errorCode ? ` · ${attempt.errorCode}` : ''}</Label>)}
   </View>)}
   <WhatsAppLink id={item.id} locale={locale} />
  </View>)}
  <Button disabled={page === 1 || query.isFetching} onPress={() => setPage(page - 1)}>{t('previous')}</Button>
  <Button disabled={!query.data || page * 20 >= query.data.pagination.total || query.isFetching} onPress={() => setPage(page + 1)}>{t('next')}</Button>
  <Button disabled={query.isFetching} onPress={() => query.refetch()}>{t('retry')}</Button>
 </>;
}
