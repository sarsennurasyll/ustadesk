import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { repairTransitionSchema } from '@ustadesk/shared';
import { TextInput, View } from 'react-native';
import { useQuery, useMutation } from '@tanstack/react-query';
import { session, queryClient } from '../auth/runtime.js';
import { Button, Label, State, useUI } from '../ui/kit.jsx';
import { approvalState, estimateFlow } from './estimate-flow.js';

export function EstimateWorkflow({ org, order }) {
 const { t, colors, money, date } = useUI();
 const { control, handleSubmit, reset, watch, formState: { errors } } = useForm({ resolver: zodResolver(repairTransitionSchema.pick({ reason: true })), defaultValues: { reason: undefined } });
 const reason = watch('reason') ?? '';
 const snapshot = useQuery({
  queryKey: ['repairs', org, 'estimate-flow', order.id], refetchInterval: 30000,
  queryFn: async ({ signal }) => {
   const rows = await Promise.all(['diagnostics', 'estimates', 'approvals'].map(async resource =>
    (await session.request({ url: '/api/v1/repairs/' + order.id + '/' + resource + '?page=1&pageSize=20', signal })).data.data.items[0]));
   return { diagnostic: rows[0], estimate: rows[1], approval: rows[2] };
  },
 });
 const change = useMutation({
  mutationFn: ({ status, reason }) => session.request({ method: 'post', url: '/api/v1/repairs/' + order.id + '/transitions', data: { status, expectedStatus: order.status, ...(status === 'DIAGNOSIS' && order.status === 'AWAITING_APPROVAL' ? { reason } : {}) } }),
  onSuccess: async () => {
   reset({ reason: undefined });
   await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['repairs', org] }),
    queryClient.invalidateQueries({ queryKey: ['crm', org, 'customers', 'card', order.customerId] }),
    queryClient.invalidateQueries({ queryKey: ['crm', org, 'devices', 'card', order.deviceId] }),
   ]);
  },
 });
 const flow = snapshot.data && estimateFlow(order, snapshot.data.diagnostic, snapshot.data.estimate, snapshot.data.approval);
 const blocked = change.isPending || snapshot.isError || snapshot.fetchStatus === 'paused' || snapshot.isFetching;
 return <View style={{ gap: 8 }}><Label>{t('estimateProcess')} · {t(order.status)}</Label>
 {snapshot.isPending && snapshot.fetchStatus !== 'paused' && <State kind="loading" />}
 {snapshot.fetchStatus === 'paused' && <State kind="offline" onRetry={() => snapshot.refetch()} />}
 {snapshot.isError && <State kind={snapshot.data ? 'cachedError' : 'error'} onRetry={() => snapshot.refetch()} />}
 {flow && <><Label>{t(flow.hint)}</Label>
 {snapshot.data.diagnostic && <Label>{t(snapshot.data.diagnostic.outcome)}</Label>}
 {snapshot.data.estimate && <Label>{t('version')} {snapshot.data.estimate.version} · {t('totalMinor')}: {money(snapshot.data.estimate.totalMinor)}</Label>}
 {snapshot.data.approval && <Label>{t('version')} {snapshot.data.approval.version} · {t(approvalState(snapshot.data.approval, snapshot.data.estimate))} · {date(snapshot.data.approval.decidedAt)}</Label>}
 {order.status === 'AWAITING_APPROVAL' && flow.targets.includes('DIAGNOSIS') && <><Label>{t('reason')}</Label><Controller control={control} name="reason" render={({ field }) => <TextInput accessibilityLabel={t('reason')} value={field.value ?? ''} onChangeText={value => field.onChange(value || undefined)} onBlur={field.onBlur} editable={!change.isPending} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: 12 }} />} /></>}
 {flow.targets.map(status => <Button key={status} testID={'workflow-transition-' + status} disabled={blocked || (status === 'DIAGNOSIS' && order.status === 'AWAITING_APPROVAL' && !reason.trim())} onPress={handleSubmit(data => change.mutate({ status, ...data }))}>{t(status)}</Button>)}
 </>}
 <Button disabled={snapshot.isFetching || change.isPending} onPress={() => queryClient.invalidateQueries({ queryKey: ['repairs', org] })}>{t('refreshDecision')}</Button>
 {errors.reason && <Label>{t('invalidInput')}</Label>}
 {change.isError && <Label>{t('flowRefresh')}</Label>}{change.isPaused && <State kind="offline" />}
 </View>;
}
