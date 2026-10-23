import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useMutation } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { diagnosticCreateSchema, diagnosticOutcomeSchema } from '@ustadesk/shared';
import { session, queryClient } from '../auth/runtime.js';
import { Button, Label, State, useUI } from '../ui/kit.jsx';

export function Diagnostics({ org, order }) {
 const { t, colors } = useUI(), [page, setPage] = useState(1), attempt = useRef(null);
 const defaults = { repairOrderId: order.id, findings: '', outcome: 'REPAIRABLE' };
 const { control, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(diagnosticCreateSchema), defaultValues: defaults });
 const history = useQuery({ queryKey: ['repairs', org, 'diagnostics', order.id, page], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/repairs/' + order.id + '/diagnostics?page=' + page + '&pageSize=20', signal })).data.data });
 const save = useMutation({
  mutationFn: data => {
   const payload = JSON.stringify(data);
   if (attempt.current?.payload !== payload) attempt.current = { payload, requestId: randomUUID() };
   return session.request({ method: 'post', url: '/api/v1/diagnostics', data: { ...data, requestId: attempt.current.requestId } });
  },
  onSuccess: async () => { attempt.current = null; reset(defaults); setPage(1); await queryClient.invalidateQueries({ queryKey: ['repairs', org] }); },
 });
 return <View style={{ gap: 8 }}><Label>{t('diagnostics')}</Label>
 {history.fetchStatus === 'paused' && <State kind="offline" onRetry={() => history.refetch()} />}
 {history.isPending && history.fetchStatus !== 'paused' && <State kind="loading" />}
 {history.isError && <State kind={history.data ? 'cachedError' : 'error'} onRetry={() => history.refetch()} />}
 {history.data?.items.length === 0 && <State kind="empty" />}
 {history.data?.items.map(row => <View key={row.id}><Label>{row.createdAt} · {t('actor')}: {row.actorId}</Label><Label>{t(row.outcome)} · {row.findings}</Label></View>)}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button>
 <Button disabled={!history.data || page * 20 >= history.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 {order.status === 'DIAGNOSIS' && <>
 <Controller name="findings" control={control} render={({ field }) => <><Label>{t('findings')}</Label><TextInput multiline accessibilityLabel={t('findings')} editable={!save.isPending} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, minHeight: 80, padding: 12 }} /></>} />
 <Controller name="outcome" control={control} render={({ field }) => <View>{diagnosticOutcomeSchema.options.map(value => <Button key={value} selected={field.value === value} disabled={save.isPending} onPress={() => field.onChange(value)}>{t(value)}</Button>)}</View>} />
 {Object.keys(errors).length > 0 && <Label>{t('invalidInput')}</Label>}
 {save.isError && <Label>{t('crmSaveError')}</Label>}
 {save.isPaused && <State kind="offline" />}
 <Button disabled={save.isPending} onPress={handleSubmit(data => save.mutate(data))}>{t('save')}</Button>
 </>}
 </View>;
}
