import { useState } from 'react';
import { TextInput, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { session, useSession, queryClient } from '../auth/runtime.js';
import { Button, Label, Screen, State, useUI } from '../ui/kit.jsx';
import { canIntake, repairFormSchema, repairListOptions } from './model.js';
import { Attachments } from './attachments.jsx';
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
 {['reportedIssue', 'accessories', 'condition', 'expectedAt', 'preliminaryPriceMinor'].map(name => <Controller key={name} name={name} control={control} render={({ field }) => <><Label>{t(name)}</Label><TextInput editable={!isSubmitting} accessibilityLabel={t(name)} value={field.value === null ? '' : String(field.value)} onChangeText={value => field.onChange(name === 'preliminaryPriceMinor' ? value === '' ? null : /^\d+$/.test(value) ? Number(value) : value : name === 'expectedAt' && value === '' ? null : value)} onBlur={field.onBlur} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, minHeight: 48, padding: 12 }} />{errors[name] && <Label>{t('invalidInput')}</Label>}</>} />)}
 {['LOW', 'NORMAL', 'URGENT'].map(priority => <Button key={priority} selected={watch('priority') === priority} onPress={() => setValue('priority', priority)}>{t(priority)}</Button>)}
 <Button disabled>{t('advanceUnavailable')}</Button>
 {Object.keys(errors).length > 0 && <Label>{t('crmSaveError')}</Label>}
 <Button disabled={isSubmitting} onPress={handleSubmit(async data => { try { await session.request({ method: 'post', url: '/api/v1/repairs', data }); await queryClient.invalidateQueries({ queryKey: ['repairs', org] }); onSaved(); } catch { setError('root', { message: 'failed' }); } })}>{t(isSubmitting ? 'loading' : 'save')}</Button>
 <Button disabled={isSubmitting} onPress={onCancel}>{t('cancel')}</Button>
 </View>;
}
function Orders({ identity }) {
 const { t } = useUI();
 const [page, setPage] = useState(1), [editor, setEditor] = useState(false), [photos, setPhotos] = useState(null);
 const options = repairListOptions(identity.organization.id, page);
 const query = useQuery({ queryKey: options.queryKey, queryFn: async ({ signal }) => (await session.request({ url: options.url, signal })).data.data });
 return <Screen><Label>{t('orders')}</Label>
 {query.isPending && <State kind={query.fetchStatus === 'paused' ? 'offline' : 'loading'} />}
 {query.isError && <State kind={query.data ? 'cachedError' : 'error'} onRetry={() => query.refetch()} />}
 {query.data?.items.length === 0 && <State kind="empty" />}
 {query.data?.items.map(item => <View key={item.id}><Label>{item.number} · {t(item.priority)} · {t(item.status)}</Label><Label>{item.reportedIssue}</Label><Button onPress={() => setPhotos(photos === item.id ? null : item.id)}>{t('repairPhotos')}</Button>{photos === item.id && <Attachments key={item.id} org={identity.organization.id} repairId={item.id} />}</View>)}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button>
 <Button disabled={!query.data || page * 20 >= query.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 {editor ? <Intake org={identity.organization.id} onSaved={() => setEditor(false)} onCancel={() => setEditor(false)} /> : <Button onPress={() => setEditor(true)}>{t('create')}</Button>}
 </Screen>;
}
export default function RepairScreen() {
 const { identity } = useSession(); const { t } = useUI();
 if (!identity) return <Screen><State kind="loading" /></Screen>;
 if (!canIntake(identity)) return <Screen><Label>{t('crmForbidden')}</Label></Screen>;
 return <Orders key={identity.organization.id + identity.membership.role} identity={identity} />;
}
