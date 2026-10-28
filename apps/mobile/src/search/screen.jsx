import { useState } from 'react';
import { Keyboard, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { session } from '../auth/runtime.js';
import { Button, Label, Screen, State, useUI } from '../ui/kit.jsx';
import { SearchField } from '../ui/SearchField.jsx';
import { useBackAction } from '../ui/sections.jsx';
import { DocumentScanner } from '../repairs/document-scanner.jsx';
import { History } from '../crm/screen.jsx';
import { searchOptions } from './model.js';

function CRMResults({ group, items, org, onOpenRepair }) {
 const { t } = useUI(), [expanded, setExpanded] = useState(null);
 return <View><Label accessibilityRole="header">{t(group)}</Label>
  {!items.length && <Label muted>{t('noSearchMatches')}</Label>}
  {items.map(row => <View key={row.id}>
   <Button testID={'search-' + group + '-' + row.id} onPress={() => setExpanded(old => old === row.id ? null : row.id)}>
    {group === 'customers' ? row.name + ' · ' + row.phone : row.manufacturer + ' · ' + row.model + (row.serialNumber ? ' · ' + row.serialNumber : '')}
    {row.archivedAt ? ' · ' + t('archived') : ''}
   </Button>
   {expanded === row.id && <History org={org} resource={group} id={row.id} onOpenRepair={onOpenRepair} />}
  </View>)}
 </View>;
}
export function GlobalSearch({ identity, value, onChange, onClose, onOpenRepair }) {
 const { t } = useUI(), [term, setTerm] = useState(null);
 useBackAction(true, onClose);
 const options = searchOptions(identity, term);
 const query = useQuery({ queryKey: options.queryKey, enabled: options.enabled, staleTime: options.staleTime, gcTime: options.gcTime,
  queryFn: async ({ signal }) => (await session.request({ url: options.url, signal })).data.data });
 const admin = ['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role);
 const open = id => { Keyboard.dismiss(); onOpenRepair(id); };
 const result = options.enabled ? query.data : undefined;
 const empty = result && !result.repairs.length && !result.customers.length && !result.devices.length;
 return <Screen scrollKey={term} header={<>
  <Label accessibilityRole="header">{t('globalSearch')}</Label>
  <SearchField value={value} onChange={onChange} onSearch={setTerm} />
  <Button testID="global-search-close" onPress={onClose}>{t('close')}</Button>
 </>}>
  {admin && <DocumentScanner onOpenRepair={open} />}
  {!options.enabled && <Label muted>{t('globalSearchHint')}</Label>}
  {options.enabled && query.isPending && <State kind={query.fetchStatus === 'paused' ? 'offline' : 'loading'} />}
  {options.enabled && !query.isPending && query.fetchStatus === 'paused' && <State kind="offline" onRetry={() => query.refetch()} />}
  {options.enabled && query.isError && <State kind={result ? 'cachedError' : 'error'} onRetry={() => query.refetch()} />}
  {empty && <Label testID="global-search-empty">{t('noSearchMatches')}</Label>}
  {result && <>
   <Label accessibilityRole="header">{t('orders')}</Label>
   {result.repairs.map(row => <View key={row.id}>
    <Button testID={'search-repair-' + row.id} onPress={() => open(row.id)}>{row.number} · {t(row.status)} · {row.device.manufacturer} {row.device.model}</Button>
    <Label>{row.customer.name} · {row.customer.phone}</Label>
   </View>)}
   {admin && <><CRMResults group="customers" items={result.customers} org={identity.organization.id} onOpenRepair={open} />
    <CRMResults group="devices" items={result.devices} org={identity.organization.id} onOpenRepair={open} /></>}
  </>}
 </Screen>;
}
