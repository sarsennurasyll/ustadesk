import { CustomerLink } from './customer-link.jsx';
import { Payments } from './payments.jsx';
import { EstimateWorkflow } from './estimate-workflow.jsx';
import { Parts } from './parts.jsx';
import { useCallback, useState } from 'react';
import { Alert, TextInput, View } from 'react-native';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useMutation } from '@tanstack/react-query';
import { repairWorkSchema } from '@ustadesk/shared';
import { journalEntries, transitionFormSchema } from './model.js';
import { session, queryClient } from '../auth/runtime.js';
import { Button, Label, Screen, Sheet, State, useUI } from '../ui/kit.jsx';
import { Panel, SectionMenu, useBackAction, useSections } from '../ui/sections.jsx';
import { Attachments } from './attachments.jsx';
import { Estimates } from './estimates.jsx';
import { Diagnostics } from './diagnostics.jsx';
export function useRepairQuery(org, key, url) {
 return useQuery({ queryKey: ['repairs', org, ...key], queryFn: async ({ signal }) => (await session.request({ url, signal })).data.data });
}
export function QueryFeedback({ query }) {
 return <>{query.fetchStatus === 'paused' && <State kind="offline" onRetry={() => query.refetch()} />}{query.isPending && query.fetchStatus !== 'paused' && <State kind="loading" />}{query.isError && <State kind={query.data ? 'cachedError' : 'error'} onRetry={() => query.refetch()} />}</>;
}
function EntryForm({ schema, defaults, fields, choices, url, org, onSaved, labels = {} }) {
 const { t, colors } = useUI();
 const { control, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(schema), defaultValues: defaults });
 const mutation = useMutation({ mutationFn: data => session.request({ method: 'post', url, data }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['repairs', org] }); reset(defaults); await onSaved?.(); } });
 return <View>{fields.map(name => <Controller key={name} name={name} control={control} render={({ field }) => <><Label>{t(labels[name] ?? name)}</Label><TextInput accessibilityLabel={t(labels[name] ?? name)} editable={!mutation.isPending} value={field.value ?? ''} onChangeText={value => field.onChange(name === 'reason' && value === '' ? undefined : value)} onBlur={field.onBlur} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: 12, minHeight: 48 }} />{errors[name] && <Label>{t('invalidInput')}</Label>}</>} />)}
 {Object.entries(choices).map(([name, values]) => <Controller key={name} name={name} control={control} render={({ field }) => <View>{values.map(value => <Button key={value} disabled={mutation.isPending} selected={field.value === value} onPress={() => field.onChange(value)}>{t(value)}</Button>)}</View>} />)}
 {Object.keys(errors).length > 0 && <Label>{t('invalidInput')}</Label>}
 {mutation.isError && <Label>{t('crmSaveError')}</Label>}
 <Button disabled={mutation.isPending} onPress={handleSubmit(data => mutation.mutate(data))}>{t('save')}</Button></View>;
}
export function RepairDetail({ org, id, identity, Picker, onClose, initialTracking }) {
 const { t, date, money } = useUI(), [page, setPage] = useState(1);
 const navigation = useSections('overview');
 const [assignmentOpen, setAssignmentOpen] = useState(false);
 const [unconfirmed, setUnconfirmed] = useState({});
 const paymentPending = useCallback(value => setUnconfirmed(previous => previous.payments === value ? previous : { ...previous, payments: value }), []);
 const partsPending = useCallback(value => setUnconfirmed(previous => previous.parts === value ? previous : { ...previous, parts: value }), []);
 const close = () => {
  const pending = Object.keys(unconfirmed).find(key => unconfirmed[key]);
  if (!pending) return onClose();
  navigation.select(pending);
  Alert.alert(t('requestUnconfirmed'), t(pending === 'payments' ? 'financeRetry' : 'stockRetryHint'));
 };
 useBackAction(true, close);
 const detail = useRepairQuery(org, ['detail', id], '/api/v1/repairs/' + id);
 const journal = useRepairQuery(org, ['journal', id, page], '/api/v1/repairs/' + id + '/journal?page=' + page + '&pageSize=20');
 const assignment = useMutation({ mutationFn: assignedMemberId => session.request({ method: 'patch', url: '/api/v1/repairs/' + id + '/assignment', data: { assignedMemberId } }), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['repairs', org] }); setAssignmentOpen(false); } });
 const order = detail.data;
 const transitions = order?.availableTransitions.filter(row => !row.blockedBy) ?? [];
 const admin = ['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role);
 const sections = [{ id: 'overview', label: 'overview' }, { id: 'workflow', label: 'workflow' }, { id: 'diagnostics', label: 'diagnostics' }, { id: 'estimates', label: 'estimates' }, ...(admin ? [{ id: 'payments', label: 'payments' }] : []), { id: 'parts', label: 'repairParts' }, { id: 'photos', label: 'repairPhotos' }, { id: 'journal', label: 'timeline' }];
 return <Screen scrollKey={navigation.active} header={<>
  <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}><Button onPress={close}>{t('back')}</Button><View style={{ flex: 1 }}><Label>{order?.number ?? t('orders')}</Label>{order && <Label muted>{t(order.status)} · {t(order.priority)}</Label>}</View></View>
  {order && <SectionMenu sections={sections} state={navigation} />}
 </>}><QueryFeedback query={detail} />
 {order && <>
 <Panel id="overview" state={navigation}>
 <Label>{order.customer?.name} · {order.customer?.phone}</Label><Label>{order.device?.manufacturer} · {order.device?.model} · {order.device?.serialNumber}</Label>
 {admin && <CustomerLink key={org + id} order={order} organizationName={identity.organization.name} initialTracking={initialTracking} />}
 {['reportedIssue', 'accessories', 'condition', 'expectedAt', 'preliminaryPriceMinor'].map(key => <Label key={key}>{t(key)}: {key === 'expectedAt' ? date(order[key]) : key === 'preliminaryPriceMinor' ? money(order[key]) : String(order[key] ?? '—')}</Label>)}
 <Label>{t('assignment')}: {order.assignedMember?.user.name ?? t('unassigned')}</Label>
 {admin && <><Button onPress={() => setAssignmentOpen(true)}>{t('changeAssignment')}</Button><Sheet visible={assignmentOpen} title={t('assignment')} onClose={() => setAssignmentOpen(false)}><View pointerEvents={assignment.isPending ? 'none' : 'auto'}><Picker resource="members" org={org} selected={order.assignedMemberId} onSelect={id => assignment.mutate(id)} /><Button disabled={assignment.isPending} onPress={() => assignment.mutate(null)}>{t('unassigned')}</Button></View>{assignment.isError && <Label>{t('crmSaveError')}</Label>}</Sheet></>}
 {assignment.isError && <Label>{t('crmSaveError')}</Label>}
 </Panel>
 <Panel id="workflow" state={navigation}>
 <EstimateWorkflow key={org + id + 'flow'} org={org} order={order} />
 {order.availableTransitions.filter(row => row.blockedBy).map(row => <Button key={row.status} testID={'blocked-transition-' + row.status} disabled>{t(row.status)} · {t(row.blockedBy)}</Button>)}
 {transitions.length > 0 && <EntryForm key={order.status} schema={transitionFormSchema(order.availableTransitions)} labels={{ reason: 'transitionReason' }} defaults={{ status: transitions[0].status, expectedStatus: order.status, comment: '', reason: undefined }} fields={['comment', 'reason']} choices={{ status: transitions.map(row => row.status) }} url={'/api/v1/repairs/' + id + '/transitions'} org={org} onSaved={() => Promise.all([queryClient.invalidateQueries({ queryKey: ['crm', org, 'customers', 'card', order.customerId] }), queryClient.invalidateQueries({ queryKey: ['crm', org, 'devices', 'card', order.deviceId] })])} />}
 </Panel>
 <Panel id="journal" state={navigation}>
 <Label>{t('timeline')}</Label><QueryFeedback query={journal} />
 {journalEntries(journal.data).map(row => <View key={row.id}><Label>{date(row.createdAt)} · {row.entryType === 'status' ? t(row.fromStatus ?? 'ACCEPTED') + ' → ' + t(row.toStatus) : t(row.kind) + ' · ' + t(row.visibility)}</Label><Label>{t('actor')}: {row.actorName ?? t('unknownActor')} · {row.description ?? row.comment} · {row.reason}</Label></View>)}
 {journal.data && journal.data.works.length === 0 && journal.data.statusHistory.length === 0 && <State kind="empty" />}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button><Button disabled={!journal.data || Math.max(journal.data.works.length, journal.data.statusHistory.length) < 20} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 <EntryForm schema={repairWorkSchema} defaults={{ description: '', kind: 'WORK', visibility: 'PRIVATE' }} fields={['description']} choices={{ kind: ['WORK', 'NOTE'], visibility: ['PRIVATE', 'PUBLIC'] }} url={'/api/v1/repairs/' + id + '/works'} org={org} />
 </Panel>
 {admin && <Panel id="payments" state={navigation}><Payments key={org + id + 'payments'} org={org} order={order} onUnconfirmedChange={paymentPending} /></Panel>}
 <Panel id="parts" state={navigation}><Parts key={org + id + 'parts'} org={org} order={order} onUnconfirmedChange={partsPending} /></Panel>
 <Panel id="diagnostics" state={navigation}><Diagnostics key={org + id} org={org} order={order} /></Panel>
 <Panel id="estimates" state={navigation}><Estimates key={org + id + 'estimate'} org={org} order={order} identity={identity} /></Panel>
 <Panel id="photos" state={navigation}><Attachments org={org} repairId={id} /></Panel>
 </>}
 </Screen>;
}
