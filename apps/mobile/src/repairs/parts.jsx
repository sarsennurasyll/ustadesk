import { useEffect, useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useQuery, useMutation } from '@tanstack/react-query';
import { reservationCreateSchema, reservationActionSchema } from '@ustadesk/shared';
import { session, queryClient } from '../auth/runtime.js';
import { Button, Label, State, useUI } from '../ui/kit.jsx';

export function Parts({ org, order, onUnconfirmedChange }) {
 const { t, colors } = useUI(), [search, setSearch] = useState(''), [page, setPage] = useState(1), [historyPage, setHistoryPage] = useState(1), [quantity, setQuantity] = useState('1'), [reason, setReason] = useState(''), [locked, setLocked] = useState(false), attempt = useRef(null);
 useEffect(() => { onUnconfirmedChange?.(locked); }, [locked, onUnconfirmedChange]);
 const items = useQuery({ queryKey: ['inventory', org, 'parts', search, page], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/inventory', params: { search, page, pageSize: 20 }, signal })).data.data });
 const history = useQuery({ queryKey: ['repairs', org, 'parts', order.id, historyPage], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/repairs/' + order.id + '/reservations', params: { page: historyPage, pageSize: 20 }, signal })).data.data });
 const mutation = useMutation({ mutationFn: async next => {
  attempt.current ??= { ...next, key: randomUUID() };
  setLocked(true);
  const current = attempt.current;
  try { return await session.request({ method: 'POST', url: current.url, data: current.data, headers: { 'Idempotency-Key': current.key } }); }
  catch (error) {
   if (error.response?.status >= 400 && error.response.status < 500 && error.response.data?.error?.code !== 'IDEMPOTENCY_CONFLICT') { attempt.current = null; setLocked(false); }
   throw error;
  }
 }, onSuccess: async () => { attempt.current = null; setLocked(false); await Promise.all([queryClient.invalidateQueries({ queryKey: ['inventory', org] }), queryClient.invalidateQueries({ queryKey: ['repairs', org] })]); } });
 const create = reservationCreateSchema.safeParse({ repairOrderId: order.id, quantity: Number(quantity), reason });
 const action = reservationActionSchema.safeParse({ reason });
 const closed = ['CANCELLED', 'DECLINED', 'DELIVERED'].includes(order.status);
 return <View style={{ gap: 8 }}><Label>{t('repairParts')}</Label>
 <TextInput accessibilityLabel={t('search')} editable={!locked} value={search} onChangeText={value => { setSearch(value); setPage(1); }} style={{ color: colors.text }} />
 <TextInput accessibilityLabel={t('quantity')} editable={!locked} value={quantity} onChangeText={setQuantity} keyboardType="number-pad" style={{ color: colors.text }} />
 <TextInput accessibilityLabel={t('reason')} editable={!locked} value={reason} onChangeText={setReason} style={{ color: colors.text }} />
 {[items, history].map((query, index) => <View key={index}>{query.fetchStatus === 'paused' ? <State kind="offline" onRetry={query.refetch} /> : query.isPending ? <State kind="loading" /> : query.isError ? <State kind="error" onRetry={query.refetch} /> : !query.data?.items.length ? <State kind="empty" /> : null}</View>)}
 {items.data?.items.map(item => <Button key={item.id} disabled={locked || closed || !create.success || item.availableQuantity < Number(quantity)} onPress={() => mutation.mutate({ url: '/api/v1/inventory/' + item.id + '/reservations', data: create.data })}>{t('reservePart')} · {item.name} · {item.sku} · {t('availableQuantity')}: {item.availableQuantity}</Button>)}
 <Button disabled={locked || page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button><Button disabled={locked || !items.data || page * 20 >= items.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 {history.data?.items.map(row => <View key={row.id}><Label>{row.item.name} · {row.item.sku} · {row.quantity} · {t(row.status)}</Label>{row.status === 'RESERVED' && ['consume', 'release'].map(operation => <Button key={operation} disabled={locked || !action.success || (closed && operation === 'consume')} onPress={() => mutation.mutate({ url: '/api/v1/reservations/' + row.id + '/' + operation, data: action.data })}>{t(operation + 'Part')}</Button>)}</View>)}
 <Button disabled={locked || historyPage === 1} onPress={() => setHistoryPage(historyPage - 1)}>{t('previous')}</Button><Button disabled={locked || !history.data || historyPage * 20 >= history.data.pagination.total} onPress={() => setHistoryPage(historyPage + 1)}>{t('next')}</Button>
 {mutation.isError && <Label>{t('stockConflict')}</Label>}{mutation.isPaused && <State kind="offline" />}
 {locked && <><Label>{t('stockRetryHint')}</Label><Button disabled={mutation.isPending} onPress={() => mutation.mutate(attempt.current)}>{t('retry')}</Button></>}
 </View>;
}
