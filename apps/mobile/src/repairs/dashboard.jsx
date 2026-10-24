import { Reports } from './reports.jsx';
import { useState } from 'react';
import { View } from 'react-native';
import { repairStatusSchema } from '@ustadesk/shared';
import { useSession } from '../auth/runtime.js';
import { Screen, State, Label, Button, useUI } from '../ui/kit.jsx';
import { useRepairQuery, QueryFeedback } from './workplace.jsx';
function Overview({ org, admin }) {
 const { t, colors, date, calendarDate } = useUI(), [days, setDays] = useState(7);
 const query = useRepairQuery(org, ['dashboard', days], '/api/v1/repairs/dashboard?days=' + days);
 const data = query.data, maximum = Math.max(1, ...(data?.chart.map(row => row.count) ?? []));
 return <Screen><Label>{t('home')}</Label><Button onPress={() => query.refetch()}>{t('retry')}</Button>
 <QueryFeedback query={query} />
 {[7, 30].map(value => <Button key={value} selected={days === value} onPress={() => setDays(value)}>{value} {t('days')}</Button>)}
 {data && <><Label>{t('activeOrders')}: {data.active}</Label><Label>{t('overdue')}: {data.overdue}</Label>
 {repairStatusSchema.options.map(status => <Label key={status}>{t(status)}: {data.counts[status] ?? 0}</Label>)}
 <Label>{t('orderChart')} · UTC</Label>
 {data.chart.map(row => <View key={row.date} accessibilityLabel={calendarDate(row.date) + ': ' + row.count}><Label>{calendarDate(row.date)}: {row.count}</Label><View style={{ height: 8, backgroundColor: colors.primary, width: (row.count / maximum * 100) + '%' }} /></View>)}
 <Label>{t('urgentOrders')}</Label>{data.urgent.length === 0 && <State kind="empty" />}{data.urgent.map(row => <Label key={row.id}>{row.number} · {row.reportedIssue}</Label>)}
 <Label>{t('latestActions')}</Label>{data.latestActions.length === 0 && <State kind="empty" />}{data.latestActions.map(row => <Label key={row.id}>{date(row.createdAt)} · {t(row.action)} · {t('actor')}: {row.actorName ?? t('unknownActor')}</Label>)}
 {admin && <Reports org={org} />}</>}
 </Screen>;
}
export default function Dashboard() {
 const { identity } = useSession();
 if (!identity) return <Screen><State kind="loading" /></Screen>;
 return <Overview key={identity.organization.id + identity.membership.id} org={identity.organization.id} admin={['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)} />;
}
