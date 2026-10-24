import { MoneyInput } from '../ui/money-input.jsx';
import { createDraftRequest } from './estimate-flow.js';
import { Approvals } from './approvals.jsx';
import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { Controller, useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useMutation } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { estimateCreateSchema } from '@ustadesk/shared';
import { session, queryClient } from '../auth/runtime.js';
import { Button, Label, State, useUI } from '../ui/kit.jsx';

export function Estimates({ org, order, identity }) {
 const { t, colors, date, money } = useUI(), [page, setPage] = useState(1), attempt = useRef(null);
 const defaults = { repairOrderId: order.id, items: [{ type: 'LABOR', description: '', quantity: 1, unitPriceMinor: 0 }], risk: '', expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() };
 const { control, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(estimateCreateSchema), defaultValues: defaults });
 const { fields, append, remove } = useFieldArray({ control, name: 'items' });
 const history = useQuery({ queryKey: ['repairs', org, 'estimates', order.id, page], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/repairs/' + order.id + '/estimates?page=' + page + '&pageSize=20', signal })).data.data });
 const latest = useQuery({ queryKey: ['repairs', org, 'estimates', order.id, 1], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/repairs/' + order.id + '/estimates?page=1&pageSize=20', signal })).data.data });
 const save = useMutation({
  mutationFn: data => {
   attempt.current ??= createDraftRequest(config => session.request(config), randomUUID);
   return attempt.current.send('/api/v1/estimates', data);
  },
  onSuccess: async () => { attempt.current = null; reset(defaults); setPage(1); await queryClient.invalidateQueries({ queryKey: ['repairs', org] }); },
 });
 return <View style={{ gap: 8 }}><Label>{t('estimates')}</Label>
 {history.fetchStatus === 'paused' && <State kind="offline" onRetry={() => history.refetch()} />}
 {history.isPending && history.fetchStatus !== 'paused' && <State kind="loading" />}
 {history.isError && <State kind={history.data ? 'cachedError' : 'error'} onRetry={() => history.refetch()} />}
 {history.data?.items.length === 0 && <State kind="empty" />}
 {history.data?.items.map(row => <View key={row.id} style={{ gap: 4 }}><Label>{t('version')}: {row.version} · {t('totalMinor')}: {money(row.totalMinor)}</Label><Label>{t('expiresAt')}: {date(row.expiresAt)} · {t('risk')}: {row.risk}</Label>{row.items.map(item => <Label key={item.id}>{t(item.type)} · {item.description} · {item.quantity} × {money(item.unitPriceMinor)} = {money(item.totalMinor)}</Label>)}{order.status === 'DIAGNOSIS' && <Button disabled={save.isPending} onPress={() => reset({ repairOrderId: order.id, risk: row.risk, expiresAt: defaults.expiresAt, items: row.items.map(({ type, description, quantity, unitPriceMinor }) => ({ type, description, quantity, unitPriceMinor })) })}>{t('reviseEstimate')}</Button>}</View>)}
 <Approvals org={org} order={order} identity={identity} estimate={latest.data?.items[0]} />
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button>
 <Button disabled={!history.data || page * 20 >= history.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 {order.status === 'DIAGNOSIS' && <>
 {fields.map((item, index) => <View key={item.id} style={{ gap: 4 }}>
 <Controller name={'items.' + index + '.type'} control={control} render={({ field }) => <View>{['LABOR', 'PART'].map(type => <Button key={type} selected={field.value === type} disabled={save.isPending} onPress={() => field.onChange(type)}>{t(type)}</Button>)}</View>} />
 {['description', 'quantity', 'unitPriceMinor'].map(name => <Controller key={name} name={'items.' + index + '.' + name} control={control} render={({ field }) => <><Label>{t(name)}</Label>{name === 'unitPriceMinor' ? <MoneyInput accessibilityLabel={t(name)} editable={!save.isPending} value={field.value} onChange={field.onChange} onBlur={field.onBlur} /> : <TextInput accessibilityLabel={t(name)} editable={!save.isPending} value={String(field.value)} keyboardType={name === 'description' ? 'default' : 'numeric'} onBlur={field.onBlur} onChangeText={text => field.onChange(name === 'description' ? text : text === '' ? '' : Number(text))} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: 12 }} />}</>} />)}
 <Button disabled={save.isPending || fields.length === 1} onPress={() => remove(index)}>{t('removeItem')}</Button>
 </View>)}
 <Button disabled={save.isPending || fields.length >= 100} onPress={() => append({ type: 'PART', description: '', quantity: 1, unitPriceMinor: 0 })}>{t('addItem')}</Button>
 {['risk', 'expiresAt'].map(name => <Controller key={name} name={name} control={control} render={({ field }) => <><Label>{t(name)}</Label><TextInput accessibilityLabel={t(name)} editable={!save.isPending} value={field.value} onBlur={field.onBlur} onChangeText={field.onChange} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: 12 }} /></>} />)}
 {Object.keys(errors).length > 0 && <Label>{t('invalidInput')}</Label>}
 {save.isError && <Label>{t('crmSaveError')}</Label>}
 {save.isPaused && <State kind="offline" />}
 <Button disabled={save.isPending} onPress={handleSubmit(data => save.mutate(data))}>{t('save')}</Button>
 </>}
 </View>;
}
