import { approvalState } from './estimate-flow.js';
import { useRef, useState } from 'react';
import { TextInput, View, Switch } from 'react-native';
import { useQuery, useMutation } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { session, queryClient } from '../auth/runtime.js';
import { Button, Label, State, useUI } from '../ui/kit.jsx';
export function Approvals({ org, order, estimate, identity }) {
 const { t, colors, date } = useUI(), attempt = useRef(null);
 const [capability, setCapability] = useState(null), [page, setPage] = useState(1), [requiresIdentityVerification, setVerification] = useState(false);
 const history = useQuery({ queryKey: ['repairs', org, 'approvals', order.id, page], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/repairs/' + order.id + '/approvals?page=' + page + '&pageSize=20', signal })).data.data });
 const role = identity.membership.role;
 const admin = ['OWNER', 'ADMINISTRATOR'].includes(role);
 const mutation = useMutation({
  mutationFn: async id => {
   if (id) return session.request({ method: 'post', url: '/api/v1/approvals/' + id + '/revoke' });
   const payload = { repairOrderId: order.id, estimateId: estimate.id, version: estimate.version, requiresIdentityVerification };
   const fingerprint = JSON.stringify(payload);
   if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, requestId: randomUUID() };
   return session.request({ method: 'post', url: '/api/v1/approvals', data: { ...payload, requestId: attempt.current.requestId } });
  },
  onSuccess: async (response, id) => {
   if (!id) { setCapability(response.data.data); attempt.current = null; }
   else if (capability?.id === id) setCapability(null);
   await Promise.all([queryClient.invalidateQueries({ queryKey: ['repairs', org, 'approvals', order.id] }), queryClient.invalidateQueries({ queryKey: ['repairs', org, 'estimate-flow', order.id] })]);
  },
 });
 return <View style={{ gap: 8 }}><Label>{t('approvals')}</Label>
 {history.fetchStatus === 'paused' && <State kind="offline" onRetry={() => history.refetch()} />}
 {history.isPending && history.fetchStatus !== 'paused' && <State kind="loading" />}
 {history.isError && <State kind={history.data ? 'cachedError' : 'error'} onRetry={() => history.refetch()} />}
 {history.data?.items.length === 0 && <State kind="empty" />}
 {history.data?.items.map(row => <View key={row.id}><Label>{t('version')}: {row.version} · {t(approvalState(row, estimate))}</Label><Label>{t('expiresAt')}: {date(row.expiresAt)} · {row.decidedAt ? date(row.decidedAt) : ''}</Label>{row.comment ? <Label>{row.comment}</Label> : null}{admin && !row.decision && !row.revokedAt && <Button disabled={mutation.isPending} onPress={() => mutation.mutate(row.id)}>{t('revokeApproval')}</Button>}</View>)}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button><Button disabled={!history.data || page * 20 >= history.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 {admin && estimate && Date.parse(estimate.expiresAt) > Date.now() && order.status === 'AWAITING_APPROVAL' && <><Label>{t('approvalNotice')}</Label><Label>{t('identityVerification')}</Label><Switch accessibilityLabel={t('identityVerification')} value={requiresIdentityVerification} onValueChange={setVerification} disabled={mutation.isPending} />{requiresIdentityVerification && <Label>{t('identityUnavailable')}</Label>}<Button disabled={mutation.isPending || requiresIdentityVerification} onPress={() => mutation.mutate(null)}>{t('issueApproval')} · {t('version')} {estimate.version}</Button></>}
 {capability && <><Label>{t('approvalCapability')}</Label><TextInput accessibilityLabel={t('approvalCapability')} editable={false} multiline value={capability.url} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: 12 }} /><Label>{t('expiresAt')}: {date(capability.expiresAt)}</Label><Button onPress={() => setCapability(null)}>{t('close')}</Button></>}
 {mutation.isError && <Label>{t(['APPROVAL_EXPIRED', 'STALE_VERSION', 'INVALID_STATUS'].includes(mutation.error?.response?.data?.error?.code) ? 'flowRefresh' : 'crmSaveError')}</Label>}{mutation.isPaused && <State kind="offline" />}
 </View>;
}
