import { Payments } from './payments.jsx';
import { EstimateWorkflow } from './estimate-workflow.jsx';
import { Parts } from './parts.jsx';
import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useMutation } from '@tanstack/react-query';
import { repairWorkSchema, repairTransitionSchema } from '@ustadesk/shared';
import { journalEntries } from './model.js';
import { session, queryClient } from '../auth/runtime.js';
import { Button, Label, State, useUI } from '../ui/kit.jsx';
import { Attachments } from './attachments.jsx';
import { Estimates } from './estimates.jsx';
import { Diagnostics } from './diagnostics.jsx';
export function useRepairQuery(org, key, url) {
 return useQuery({ queryKey: ['repairs', org, ...key], queryFn: async ({ signal }) => (await session.request({ url, signal })).data.data });
}
export function QueryFeedback({ query }) {
 return <>{query.fetchStatus === 'paused' && <State kind="offline" onRetry={() => query.refetch()} />}{query.isPending && query.fetchStatus !== 'paused' && <State kind="loading" />}{query.isError && <State kind={query.data ? 'cachedError' : 'error'} onRetry={() => query.refetch()} />}</>;
}
function EntryForm({ schema, defaults, fields, choices, url, org, onSaved }) {
 const { t, colors } = useUI();
 const { control, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(schema), defaultValues: defaults });
 const mutation = useMutation({ mutationFn: data => session.request({ method: 'post', url, data }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['repairs', org] }); reset(defaults); await onSaved?.(); } });
 return <View>{fields.map(name => <Controller key={name} name={name} control={control} render={({ field }) => <><Label>{t(name)}</Label><TextInput accessibilityLabel={t(name)} editable={!mutation.isPending} value={field.value ?? ''} onChangeText={value => field.onChange(name === 'reason' && value === '' ? undefined : value)} onBlur={field.onBlur} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: 12, minHeight: 48 }} />{errors[name] && <Label>{t('invalidInput')}</Label>}</>} />)}
 {Object.entries(choices).map(([name, values]) => <Controller key={name} name={name} control={control} render={({ field }) => <View>{values.map(value => <Button key={value} disabled={mutation.isPending} selected={field.value === value} onPress={() => field.onChange(value)}>{t(value)}</Button>)}</View>} />)}
 {Object.keys(errors).length > 0 && <Label>{t('invalidInput')}</Label>}
 {mutation.isError && <Label>{t('crmSaveError')}</Label>}
 <Button disabled={mutation.isPending} onPress={handleSubmit(data => mutation.mutate(data))}>{t('save')}</Button></View>;
}
export function RepairDetail({ org, id, identity, Picker, onClose }) {
 const { t } = useUI(), [page, setPage] = useState(1);
 const detail = useRepairQuery(org, ['detail', id], '/api/v1/repairs/' + id);
 const journal = useRepairQuery(org, ['journal', id, page], '/api/v1/repairs/' + id + '/journal?page=' + page + '&pageSize=20');
 const assignment = useMutation({ mutationFn: assignedMemberId => session.request({ method: 'patch', url: '/api/v1/repairs/' + id + '/assignment', data: { assignedMemberId } }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['repairs', org] }) });
 const order = detail.data;
 const admin = ['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role);
 return <View style={{ gap: 12 }}><Button onPress={onClose}>{t('back')}</Button><QueryFeedback query={detail} />
 {order && <><Label>{order.number} · {t(order.status)} · {t(order.priority)}</Label>
 <Label>{order.customer?.name} · {order.customer?.phone}</Label><Label>{order.device?.manufacturer} · {order.device?.model} · {order.device?.serialNumber}</Label>
 {['reportedIssue', 'accessories', 'condition', 'expectedAt', 'preliminaryPriceMinor'].map(key => <Label key={key}>{t(key)}: {String(order[key] ?? '—')}</Label>)}
 <Label>{t('assignment')}: {order.assignedMember?.user.name ?? t('unassigned')}</Label>
 {admin && <View pointerEvents={assignment.isPending ? 'none' : 'auto'}><Picker resource="members" org={org} selected={order.assignedMemberId} onSelect={id => assignment.mutate(id)} /><Button disabled={assignment.isPending} onPress={() => assignment.mutate(null)}>{t('unassigned')}</Button></View>}
 {assignment.isError && <Label>{t('crmSaveError')}</Label>}
 {order.availableTransitions.length > 0 && <EntryForm key={order.status} schema={repairTransitionSchema} defaults={{ status: order.availableTransitions[0].status, expectedStatus: order.status, comment: '', reason: undefined }} fields={['comment', 'reason']} choices={{ status: order.availableTransitions.map(row => row.status) }} url={'/api/v1/repairs/' + id + '/transitions'} org={org} onSaved={() => Promise.all([queryClient.invalidateQueries({ queryKey: ['crm', org, 'customers', 'card', order.customerId] }), queryClient.invalidateQueries({ queryKey: ['crm', org, 'devices', 'card', order.deviceId] })])} />}
 <Label>{t('timeline')}</Label><QueryFeedback query={journal} />
 {journalEntries(journal.data).map(row => <View key={row.id}><Label>{row.createdAt} · {row.entryType === 'status' ? t(row.fromStatus ?? 'ACCEPTED') + ' → ' + t(row.toStatus) : t(row.kind) + ' · ' + t(row.visibility)}</Label><Label>{t('actor')}: {row.actorId} · {row.description ?? row.comment} · {row.reason}</Label></View>)}
 {journal.data && journal.data.works.length === 0 && journal.data.statusHistory.length === 0 && <State kind="empty" />}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button><Button disabled={!journal.data || Math.max(journal.data.works.length, journal.data.statusHistory.length) < 20} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 <EntryForm schema={repairWorkSchema} defaults={{ description: '', kind: 'WORK', visibility: 'PRIVATE' }} fields={['description']} choices={{ kind: ['WORK', 'NOTE'], visibility: ['PRIVATE', 'PUBLIC'] }} url={'/api/v1/repairs/' + id + '/works'} org={org} />
 <EstimateWorkflow key={org + id + 'flow'} org={org} order={order} />
 {admin && <Payments key={org + id + 'payments'} org={org} order={order} />}
 <Parts key={org + id + 'parts'} org={org} order={order} />
 <Diagnostics key={org + id} org={org} order={order} />
 <Estimates key={org + id + "estimate"} org={org} order={order} identity={identity} />
 <Attachments org={org} repairId={id} /></>}
 </View>;
}
