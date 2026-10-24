import { useEffect, useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useQuery, useMutation } from '@tanstack/react-query';
import { paymentCreateSchema, refundCreateSchema, discountCreateSchema } from '@ustadesk/shared';
import { MoneyInput } from '../ui/money-input.jsx';
import { session, queryClient } from '../auth/runtime.js';
import { Button, Label, State, useUI } from '../ui/kit.jsx';

export function Payments({ org, order, onUnconfirmedChange }) {
 const { t, colors, money, date } = useUI(), [amount, setAmount] = useState(NaN), [reason, setReason] = useState(''), [method, setMethod] = useState('CASH'), [page, setPage] = useState(1), [kind, setKind] = useState('payments'), [locked, setLocked] = useState(false), attempt = useRef(null);
 useEffect(() => { onUnconfirmedChange?.(locked); }, [locked, onUnconfirmedChange]);
 const summary = useQuery({ queryKey: ['finances', org, order.id], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/repairs/' + order.id + '/finances', signal })).data.data });
 const history = useQuery({ queryKey: ['finances', org, order.id, kind, page], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/' + kind, params: { repairOrderId: order.id, page, pageSize: 20 }, signal })).data.data });
 const mutation = useMutation({ mutationFn: async next => {
  attempt.current ??= { ...next, key: randomUUID() };
  setLocked(true);
  const current = attempt.current;
  try { return await session.request({ method: 'POST', url: current.url, data: current.data, headers: { 'Idempotency-Key': current.key } }); }
  catch (error) {
   if (error.response?.status >= 400 && error.response.status < 500 && error.response.data?.error?.code !== 'IDEMPOTENCY_CONFLICT') { attempt.current = null; setLocked(false); }
   throw error;
  }
 }, onSuccess: async () => { attempt.current = null; setLocked(false); setAmount(NaN); setReason(''); await queryClient.invalidateQueries({ queryKey: ['finances', org, order.id] }); } });
 const payment = paymentCreateSchema.safeParse({ repairOrderId: order.id, amountMinor: amount, method, reason });
 const discount = discountCreateSchema.safeParse({ repairOrderId: order.id, amountMinor: amount, reason });
 const send = (url, data) => mutation.mutate({ url: '/api/v1/' + url, data });
 return <View style={{ gap: 8 }}><Label>{t('payments')}</Label><Label>{t('manualPaymentNotice')}</Label>
 {[summary, history].map((query, index) => <View key={index}>{query.fetchStatus === 'paused' ? <State kind="offline" onRetry={query.refetch} /> : query.isPending ? <State kind="loading" /> : query.isError ? <State kind="error" onRetry={query.refetch} /> : null}</View>)}
 {summary.data && ['priceMinor', 'discountMinor', 'totalMinor', 'paidMinor', 'refundedMinor', 'debtMinor', 'creditMinor'].map(field => <Label key={field}>{t(field)}: {money(summary.data[field])}</Label>)}
 <Label>{t('amountMinor')}</Label><MoneyInput accessibilityLabel={t('amountMinor')} editable={!locked} value={amount} onChange={setAmount} />
 <TextInput accessibilityLabel={t('reason')} editable={!locked} value={reason} onChangeText={setReason} style={{ color: colors.text }} />
 {['CASH', 'BANK_TRANSFER', 'KASPI_MANUAL', 'OTHER'].map(value => <Button key={value} disabled={locked || method === value} onPress={() => setMethod(value)}>{t(value)}</Button>)}
 <Button disabled={locked || !payment.success} onPress={() => send('payments', payment.data)}>{t('recordPayment')}</Button>
 <Button disabled={locked || !discount.success} onPress={() => send('discounts', discount.data)}>{t('recordDiscount')}</Button>
 {['payments', 'refunds', 'discounts'].map(value => <Button key={value} disabled={kind === value} onPress={() => { setKind(value); setPage(1); }}>{t(value)}</Button>)}
 {history.data?.items.length === 0 && <State kind="empty" />}
 {history.data?.items.map(row => {
  const refund = refundCreateSchema.safeParse({ paymentId: row.id, amountMinor: amount, reason });
  return <View key={row.id}><Label>{date(row.createdAt)} · {money(row.amountMinor)} · {row.method ? t(row.method) : row.paymentId ?? ''} · {row.reason}</Label>{kind === 'payments' && <Button disabled={locked || !refund.success} onPress={() => send('refunds', refund.data)}>{t('recordRefund')}</Button>}</View>;
 })}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button><Button disabled={!history.data || page * 20 >= history.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 {mutation.isError && <Label>{t('financeError')}</Label>}{mutation.isPaused && <State kind="offline" />}
 {locked && <><Label>{t('financeRetry')}</Label><Button disabled={mutation.isPending} onPress={() => mutation.mutate(attempt.current)}>{t('retry')}</Button></>}
 </View>;
}
