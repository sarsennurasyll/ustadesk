import { useEffect, useState } from 'react';
import { TextInput, View } from 'react-native';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { session, useSession, queryClient } from '../auth/runtime.js';
import { Button, Label, Screen, State, useUI } from '../ui/kit.jsx';
import { canUseCRM, crmCardOptions, crmListOptions, customerFormSchema, deviceFormSchema, saveCRM, hasDuplicatePhone } from './model.js';
function Input({ name, value, onChange, onBlur, disabled }) {
 const { t, colors } = useUI();
 return <TextInput accessibilityLabel={t(name)} value={value} onChangeText={onChange} onBlur={onBlur} editable={!disabled} maxLength={name === 'search' ? 200 : undefined} multiline={name === 'notes'} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: 12, minHeight: 48, borderRadius: 8 }} />;
}
function Form({ resource, item, customerId, onSaved, onCancel }) {
 const { t } = useUI();
 const fields = resource === 'customers' ? ['name', 'phone', 'email', 'notes'] : ['type', 'manufacturer', 'model', 'serialNumber'];
 const schema = resource === 'customers' ? customerFormSchema : deviceFormSchema;
 const { control, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(schema), defaultValues: { ...Object.fromEntries(fields.map(field => [field, item?.[field] ?? ''])), ...(resource === 'devices' ? { customerId } : {}) } });
 return <View style={{ gap: 8 }}>
  {fields.map(name => <Controller key={name} name={name} control={control} render={({ field }) => <><Label>{t(name)}</Label><Input name={name} value={field.value} onChange={field.onChange} onBlur={field.onBlur} disabled={isSubmitting} />{errors[name] && <Label>{t('invalidInput')}</Label>}</>} />)}
  {errors.root && <Label>{t('crmSaveError')}</Label>}
  <Button disabled={isSubmitting} onPress={handleSubmit(async data => { try { const result = await saveCRM(config => session.request(config), resource, item?.id, data); onSaved(result); } catch { setError('root', { message: 'failed' }); } })}>{t(isSubmitting ? 'loading' : 'save')}</Button>
  <Button disabled={isSubmitting} onPress={onCancel}>{t('cancel')}</Button>
 </View>;
}
export function History({ org, resource, id, onOpenRepair }) {
 const { t } = useUI();
 const options = crmCardOptions(org, resource, id);
 const query = useQuery({ queryKey: options.queryKey, queryFn: async ({ signal }) => (await session.request({ url: options.url, signal })).data.data });
 return <View style={{ gap: 8 }}>
  <Label>{t('visitHistory')}</Label>
  {query.isPending && <State kind={query.fetchStatus === 'paused' ? 'offline' : 'loading'} />}
  {!query.isPending && query.fetchStatus === 'paused' && <State kind="offline" />}
  {query.isError && <State kind={query.data ? 'cachedError' : 'error'} onRetry={() => query.refetch()} />}
  {query.data?.items.length === 0 && <Label>{t('noVisits')}</Label>}
  {query.data?.items.map(item => <View key={item.id}>{onOpenRepair ? <Button onPress={() => onOpenRepair(item.id)}>{item.number} · {t(item.status)}</Button> : <Label>{item.number} · {t(item.status)}</Label>}<Label>{item.reportedIssue} · {item.acceptedAt}</Label></View>)}
 </View>;
}
function Collection({ org, resource, customerId, onSelect, writable = true }) {
 const { t } = useUI();
 const [search, setSearch] = useState('');
 const [filter, setFilter] = useState({ search: '', page: 1, archived: 'false' });
 const [editor, setEditor] = useState(null);
 const [duplicate, setDuplicate] = useState(false);
 const [historyId, setHistoryId] = useState(null);
 useEffect(() => { const timer = setTimeout(() => setFilter(old => ({ ...old, search, page: 1 })), 350); return () => clearTimeout(timer); }, [search]);
 const options = crmListOptions(org, resource, { ...filter, customerId });
 const query = useQuery({ queryKey: options.queryKey, queryFn: async ({ signal }) => (await session.request({ url: options.url, signal })).data.data });
 const invalidate = () => queryClient.invalidateQueries({ queryKey: ['crm', org, resource] });
 const archive = useMutation({ mutationFn: id => session.request({ method: 'delete', url: `/api/v1/${resource}/${id}` }), onSuccess: invalidate });
 return <>
  <Label>{t(resource)}</Label><Input name="search" value={search} onChange={setSearch} />
  <Button selected={filter.archived === 'true'} onPress={() => setFilter(old => ({ ...old, page: 1, archived: old.archived === 'true' ? 'false' : 'true' }))}>{t('archived')}</Button>
  {query.isPending && <State kind={query.fetchStatus === 'paused' ? 'offline' : 'loading'} />}
  {!query.isPending && query.fetchStatus === 'paused' && <State kind="offline" />}
  {query.isError && <State kind={query.data ? 'cachedError' : 'error'} onRetry={() => query.refetch()} />}
  <Button disabled={query.isFetching} onPress={() => query.refetch()}>{t('retry')}</Button>
  {query.data?.items.length === 0 && <State kind="empty" />}
  {query.data?.items.map(item => <View key={item.id} style={{ gap: 8 }}>
   <Label>{resource === 'customers' ? item.name : `${item.type} · ${item.manufacturer} · ${item.model}`}</Label>
   {(resource === 'customers' ? ['phone', 'email', 'notes'] : ['serialNumber']).map(field => item[field] ? <Label key={field}>{t(field)}: {item[field]}</Label> : null)}
   {item.archivedAt && <Label>{t('archived')}</Label>}
   <Button onPress={() => setHistoryId(old => old === item.id ? null : item.id)}>{t('visitHistory')}</Button>
   {historyId === item.id && <History org={org} resource={resource} id={item.id} />}
   {onSelect && <Button onPress={() => onSelect(item)}>{t('devices')}</Button>}
   {!item.archivedAt && writable && <><Button disabled={archive.isPending} onPress={() => { setDuplicate(false); setEditor(item); }}>{t('edit')}</Button><Button disabled={archive.isPending} onPress={() => archive.mutate(item.id)}>{t('archive')}</Button></>}
  </View>)}
  {archive.isError && <Label>{t('crmSaveError')}</Label>}
  <Button disabled={filter.page === 1 || query.isFetching} onPress={() => setFilter(old => ({ ...old, page: old.page - 1 }))}>{t('previous')}</Button><Label>{filter.page}</Label>
  <Button disabled={!query.data || filter.page * 20 >= query.data.pagination.total || query.isFetching} onPress={() => setFilter(old => ({ ...old, page: old.page + 1 }))}>{t('next')}</Button>
  {duplicate && <Label>{t('duplicatePhone')}</Label>}
  {writable && !editor && <Button onPress={() => { setDuplicate(false); setEditor({}); }}>{t('create')}</Button>}
  {editor && <Form key={editor.id ?? 'new'} resource={resource} item={editor} customerId={customerId} onCancel={() => setEditor(null)} onSaved={result => { setDuplicate(hasDuplicatePhone(result)); setEditor(null); void invalidate(); }} />}
 </>;
}
function CRM({ identity }) {
 const { t } = useUI();
 const [customer, setCustomer] = useState(null);
 if (!canUseCRM(identity)) return <Screen><Label>{t('crmForbidden')}</Label></Screen>;
 return <Screen>{customer ? <><Button onPress={() => setCustomer(null)}>{t('customers')}</Button><Label>{customer.name} · {customer.phone}</Label><History org={identity.organization.id} resource="customers" id={customer.id} /><Collection key={customer.id} org={identity.organization.id} resource="devices" customerId={customer.id} writable={!customer.archivedAt} /></> : <Collection org={identity.organization.id} resource="customers" onSelect={setCustomer} />}</Screen>;
}
export default function CRMScreen() {
 const { identity } = useSession();
 return identity ? <CRM key={`${identity.organization.id}:${identity.membership.role}`} identity={identity} /> : <Screen><State kind="loading" /></Screen>;
}
