import { useEffect, useState } from 'react';
import { Keyboard, RefreshControl, TextInput, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { session, useSession, queryClient } from '../auth/runtime.js';
import { Button, Label, Screen, Sheet, State, useUI } from '../ui/kit.jsx';
import { MoneyInput } from '../ui/money-input.jsx';
import { canIntake, repairFormSchema, repairListOptions } from './model.js';
import { RepairDetail, QueryFeedback } from './workplace.jsx';
import { repairStatusSchema } from '@ustadesk/shared';
import { GlobalSearch } from '../search/screen.jsx';
function Picker({ resource, org, customerId, onSelect, selected }) {
 const { t } = useUI();
 const [page, setPage] = useState(1);
 const url = resource === 'members' ? '/api/v1/organizations/' + org + '/members?page=' + page + '&pageSize=20' : '/api/v1/' + resource + '?page=' + page + '&pageSize=20' + (customerId ? '&customerId=' + customerId : '');
 const query = useQuery({ queryKey: ['repairs', org, 'picker', resource, customerId, page], queryFn: async ({ signal }) => (await session.request({ url, signal })).data.data });
 return <View><Label>{t(resource === 'members' ? 'assignment' : resource)}</Label>
 {query.isPending && <State kind={query.fetchStatus === 'paused' ? 'offline' : 'loading'} />}
 {query.isError && <State kind="error" onRetry={() => query.refetch()} />}
 {query.data?.items.length === 0 && <State kind="empty" />}
 {query.data?.items.filter(item => resource !== 'members' || item.active && item.role === 'TECHNICIAN').map(item => <Button key={item.id} selected={selected === item.id} onPress={() => onSelect(item.id)}>{item.name ?? item.user?.name ?? item.model}</Button>)}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button>
 <Button disabled={!query.data || page * 20 >= query.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 </View>;
}
function Intake({ org, onSaved, onCancel }) {
 const { t, colors } = useUI();
 const { control, watch, setValue, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(repairFormSchema), defaultValues: { requestId: Crypto.randomUUID(), customerId: '', deviceId: '', reportedIssue: '', priority: 'NORMAL', assignedMemberId: null, accessories: '', condition: '', expectedAt: null, preliminaryPriceMinor: null } });
 const customerId = watch('customerId');
 return <View style={{ gap: 8 }}>
 <Picker resource="customers" org={org} selected={customerId} onSelect={id => { setValue('customerId', id); setValue('deviceId', ''); }} />
 {customerId && <Picker key={customerId} resource="devices" org={org} customerId={customerId} selected={watch('deviceId')} onSelect={id => setValue('deviceId', id)} />}
 <Picker resource="members" org={org} selected={watch('assignedMemberId')} onSelect={id => setValue('assignedMemberId', id)} />
 <Button onPress={() => setValue('assignedMemberId', null)}>{t('unassigned')}</Button>
 {['reportedIssue', 'accessories', 'condition', 'expectedAt', 'preliminaryPriceMinor'].map(name => <Controller key={name} name={name} control={control} render={({ field }) => <><Label>{t(name)}</Label>{name === 'preliminaryPriceMinor' ? <MoneyInput nullable value={field.value} onChange={field.onChange} onBlur={field.onBlur} editable={!isSubmitting} accessibilityLabel={t(name)} /> : <TextInput editable={!isSubmitting} accessibilityLabel={t(name)} value={field.value === null ? '' : String(field.value)} onChangeText={value => field.onChange(name === 'preliminaryPriceMinor' ? value === '' ? null : /^\d+$/.test(value) ? Number(value) : value : name === 'expectedAt' && value === '' ? null : value)} onBlur={field.onBlur} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, minHeight: 48, padding: 12 }} />}{errors[name] && <Label>{t('invalidInput')}</Label>}</>} />)}
 {['LOW', 'NORMAL', 'URGENT'].map(priority => <Button key={priority} selected={watch('priority') === priority} onPress={() => setValue('priority', priority)}>{t(priority)}</Button>)}
 <Label>{t('advanceInOrder')}</Label>
 {Object.keys(errors).length > 0 && <Label>{t('crmSaveError')}</Label>}
 <Button disabled={isSubmitting} onPress={handleSubmit(async data => { try { const response = await session.request({ method: 'post', url: '/api/v1/repairs', data }); await Promise.all([queryClient.invalidateQueries({ queryKey: ['repairs', org] }), queryClient.invalidateQueries({ queryKey: ['crm', org, 'customers', 'card', data.customerId] }), queryClient.invalidateQueries({ queryKey: ['crm', org, 'devices', 'card', data.deviceId] })]); onSaved(response.data.data); } catch { setError('root', { message: 'failed' }); } })}>{t(isSubmitting ? 'loading' : 'save')}</Button>
 <Button disabled={isSubmitting} onPress={onCancel}>{t('cancel')}</Button>
 </View>;
}
function Orders({ identity }) {
 const { t, colors } = useUI();
 const [search, setSearch] = useState('');
 const [page, setPage] = useState(1), [editor, setEditor] = useState(false), [selected, setSelected] = useState(null), [filters, setFilters] = useState({});
 const [filtersOpen, setFiltersOpen] = useState(false);
 const [globalSearch, setGlobalSearch] = useState(null);
 const org = identity.organization.id;
 useEffect(() => { const timer = setTimeout(() => { setFilters(previous => ({ ...previous, search })); setPage(1); }, 350); return () => clearTimeout(timer); }, [search]);
 const options = repairListOptions(org, page, filters.search ?? '', filters);
 const query = useQuery({ queryKey: options.queryKey, staleTime: options.staleTime, queryFn: async ({ signal }) => (await session.request({ url: options.url, signal })).data.data });
 const filter = (key, value) => { setFilters(previous => ({ ...previous, [key]: value })); setPage(1); };
 if (selected) return <RepairDetail key={selected.id} org={org} id={selected.id} initialTracking={selected.tracking} identity={identity} Picker={Picker} onClose={() => setSelected(null)} />;
 if (globalSearch !== null) return <GlobalSearch identity={identity} value={globalSearch} onChange={setGlobalSearch} onClose={() => setGlobalSearch(null)} onOpenRepair={id => setSelected({ id })} />;
 if (editor) return <Screen header={<Label accessibilityRole="header">{t('create')}</Label>} scrollKey="intake"><Intake org={org} onSaved={order => { setEditor(false); setSelected({ id: order.id, tracking: order.tracking ? { url: order.tracking.url } : undefined }); }} onCancel={() => setEditor(false)} /></Screen>;
 const filterCount = Object.entries(filters).filter(([key, value]) => key !== 'search' && value !== undefined).length;
 return <Screen scrollKey={options.url} refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => query.refetch()} tintColor={colors.primary} />} header={<>
 <TextInput accessibilityLabel={t('search')} placeholder={t('search')} placeholderTextColor={colors.muted} value={search} onChangeText={setSearch} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, borderRadius: 10, minHeight: 48, padding: 12, fontSize: 16 }} />
 <Button testID="orders-global-search" onPress={() => { Keyboard.dismiss(); setGlobalSearch(''); }}>{t('globalSearch')}</Button>
 <View style={{ flexDirection: 'row', gap: 8 }}>
 {canIntake(identity) && <Button testID="orders-create" variant="primary" style={{ flex: 1 }} onPress={() => { Keyboard.dismiss(); setEditor(true); }}>{t('create')}</Button>}
 <Button testID="orders-filters" expanded={filtersOpen} style={{ flex: 1 }} onPress={() => { Keyboard.dismiss(); setFiltersOpen(true); }}>{t('filters')}{filterCount ? ` (${filterCount})` : ''}</Button>
 </View>
 </>}>
 <Sheet visible={filtersOpen} title={t('filters')} onClose={() => setFiltersOpen(false)}>
 <Button onPress={() => { setSearch(''); setFilters({}); setPage(1); }}>{t('allOrders')}</Button>
 <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{repairStatusSchema.options.map(status => <Button key={status} selected={filters.status === status} onPress={() => filter('status', filters.status === status ? undefined : status)}>{t(status)}</Button>)}</View>
 <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{['LOW', 'NORMAL', 'URGENT'].map(priority => <Button key={priority} selected={filters.priority === priority} onPress={() => filter('priority', filters.priority === priority ? undefined : priority)}>{t(priority)}</Button>)}</View>
 <Button selected={filters.overdue === 'true'} onPress={() => filter('overdue', filters.overdue ? undefined : 'true')}>{t('overdue')}</Button>
 {canIntake(identity) && <><Picker resource="members" org={org} selected={filters.assignedMemberId} onSelect={id => filter('assignedMemberId', id)} /><Button selected={filters.assignedMemberId === 'unassigned'} onPress={() => filter('assignedMemberId', 'unassigned')}>{t('unassigned')}</Button></>}
 </Sheet>
 <QueryFeedback query={query} />
 {query.data?.items.length === 0 && <State kind="empty" />}
 {query.data?.items.map(item => <View key={item.id}><Button testID={'repair-' + item.id} onPress={() => { Keyboard.dismiss(); setSelected({ id: item.id }); }}>{item.number} · {t(item.priority)} · {t(item.status)}</Button><Label>{item.reportedIssue}</Label></View>)}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button>
 <Button disabled={!query.data || page * 20 >= query.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 </Screen>;
}
export default function RepairScreen() {
 const { identity } = useSession();
 if (!identity) return <Screen><State kind="loading" /></Screen>;
 return <Orders key={identity.organization.id + identity.membership.id + identity.membership.role} identity={identity} />;
}
