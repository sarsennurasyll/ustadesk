import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { randomUUID } from 'expo-crypto';
import { inventoryCreateSchema, stockMovementSchema, supplierCreateSchema } from '@ustadesk/shared';
import { session, useSession, queryClient } from '../auth/runtime.js';
import { MoneyInput } from '../ui/money-input.jsx';
import { Screen, Button, Label, State, useUI } from '../ui/kit.jsx';
function Feedback({ query }) {
 return <>{query.fetchStatus === 'paused' ? <State kind="offline" /> : query.isPending ? <State kind="loading" /> : null}{query.isError && <State kind={query.data ? 'cachedError' : 'error'} onRetry={() => query.refetch()} />}{query.data?.items?.length === 0 && <State kind="empty" />}</>;
}
function Form({ schema, defaults, fields, send, saved, locked = false }) {
 const { t, colors } = useUI();
 const { control, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(schema), defaultValues: defaults });
 const save = useMutation({ mutationFn: send, onSuccess: saved });
 return <View style={{ gap: 8 }}>{fields.map(([key, numeric]) => <Controller key={key} name={key} control={control} render={({ field }) => <><Label>{t(key)}</Label>{key.endsWith('Minor') ? <MoneyInput accessibilityLabel={t(key)} value={field.value} onChange={field.onChange} onBlur={field.onBlur} editable={!save.isPending && !locked} /> : <TextInput accessibilityLabel={t(key)} value={String(field.value ?? '')} onChangeText={value => field.onChange(numeric ? (value.trim() ? Number(value) : NaN) : value)} onBlur={field.onBlur} editable={!save.isPending && !locked} keyboardType={numeric ? 'numbers-and-punctuation' : 'default'} style={{ color: colors.text, padding: 12, borderWidth: 1, borderColor: colors.border }} />}</>} />)}
 {Object.keys(errors).length > 0 && <Label>{t('invalidInput')}</Label>}
 {save.isError && <Label>{t(save.error?.response?.data?.error?.code === 'IDEMPOTENCY_CONFLICT' ? 'stockConflict' : 'crmSaveError')}</Label>}
 {save.isPaused && <State kind="offline" />}
 <Button disabled={save.isPending} onPress={handleSubmit(data => save.mutate(data))}>{t(locked ? 'retry' : 'save')}</Button></View>;
}
function Movement({ item, org, done }) {
 const { t } = useUI(), [type, setType] = useState('RECEIPT'), attempt = useRef(null), [locked, setLocked] = useState(false);
 return <View><Label>{item.name}</Label><Button disabled={locked} selected={type === 'RECEIPT'} onPress={() => setType('RECEIPT')}>{t('RECEIPT')}</Button><Button disabled={locked} selected={type === 'ADJUSTMENT'} onPress={() => setType('ADJUSTMENT')}>{t('ADJUSTMENT')}</Button>
 <Form key={type} schema={stockMovementSchema} defaults={{ inventoryItemId: item.id, type, quantity: 1, reason: '', ...(type === 'RECEIPT' ? { unitCostMinor: Number(item.purchasePriceMinor) } : {}) }} fields={type === 'RECEIPT' ? [['quantity', true], ['unitCostMinor', true], ['reason']] : [['quantity', true], ['reason']]} locked={locked} send={data => {
  attempt.current ??= { key: randomUUID(), data };
  setLocked(true);
  return session.request({ method: 'POST', url: '/api/v1/stock-movements', headers: { 'Idempotency-Key': attempt.current.key }, data: attempt.current.data }).catch(error => {
   const status = error.response?.status;
   if (status >= 400 && status < 500 && error.response?.data?.error?.code !== 'IDEMPOTENCY_CONFLICT') { attempt.current = null; setLocked(false); }
   throw error;
  });
 }} saved={async () => { await queryClient.invalidateQueries({ queryKey: ['inventory', org] }); done(); }} />
 {locked && <Label>{t('stockRetryHint')}</Label>}
 </View>;
}
function Inventory({ identity }) {
 const { t, colors, money, date } = useUI();
 const org = identity?.organization.id, admin = ['OWNER', 'ADMINISTRATOR'].includes(identity?.membership.role);
 const [page, setPage] = useState(1), [search, setSearch] = useState(''), [low, setLow] = useState(false), [mode, setMode] = useState(null), [selected, setSelected] = useState(null), [supplierId, setSupplierId] = useState(null), [supplierPage, setSupplierPage] = useState(1), [historyPage, setHistoryPage] = useState(1);
 const list = useQuery({ queryKey: ['inventory', org, page, search, low], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/inventory', params: { page, pageSize: 20, search, ...(low ? { lowStock: 'true' } : {}) }, signal })).data.data });
 const suppliers = useQuery({ queryKey: ['inventory', org, 'suppliers', supplierPage], queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/suppliers', params: { page: supplierPage, pageSize: 20 }, signal })).data.data });
 const history = useQuery({ queryKey: ['inventory', org, 'history', selected?.id, historyPage], enabled: !!selected, queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/stock-movements', params: { inventoryItemId: selected.id, page: historyPage, pageSize: 20 }, signal })).data.data });
 const detail = useQuery({ queryKey: ['inventory', org, 'detail', selected?.id], enabled: !!selected, queryFn: async ({ signal }) => (await session.request({ url: '/api/v1/inventory/' + selected.id, signal })).data.data });
 const current = detail.data ?? selected;
 const finish = async () => { setMode(null); await queryClient.invalidateQueries({ queryKey: ['inventory', org] }); };
 return <Screen><Label>{t('stock')}</Label><TextInput accessibilityLabel={t('search')} value={search} onChangeText={value => { setSearch(value); setPage(1); }} style={{ color: colors.text, borderColor: colors.border, borderWidth: 1, padding: 12 }} /><Button selected={low} onPress={() => { setLow(!low); setPage(1); }}>{t('lowStock')}</Button>
 <Feedback query={list} />{list.data?.items.map(item => <Button key={item.id} selected={selected?.id === item.id} onPress={() => { setSelected(item); setMode(null); setHistoryPage(1); }}><Label>{item.name} · {item.sku} · {t('quantity')}: {item.quantity} · {t('minimumQuantity')}: {item.minimumQuantity}{item.quantity <= item.minimumQuantity ? ' ⚠' : ''}</Label></Button>)}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button><Button disabled={!list.data || page * 20 >= list.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 {admin && <><Button onPress={() => setMode('create')}>{t('create')}</Button><Button onPress={() => setMode('supplier')}>{t('suppliers')}</Button></>}
 {mode === 'supplier' && <><Feedback query={suppliers} />{suppliers.data?.items.map(row => <Label key={row.id}>{row.name}</Label>)}<Button disabled={supplierPage === 1} onPress={() => setSupplierPage(supplierPage - 1)}>{t('previous')}</Button><Button disabled={!suppliers.data || supplierPage * 20 >= suppliers.data.pagination.total} onPress={() => setSupplierPage(supplierPage + 1)}>{t('next')}</Button><Form schema={supplierCreateSchema} defaults={{ name: '' }} fields={[['name']]} send={data => session.request({ method: 'POST', url: '/api/v1/suppliers', data })} saved={finish} /></>}
 {mode === 'create' && <><Label>{t('suppliers')}</Label><Feedback query={suppliers} /><Button selected={!supplierId} onPress={() => setSupplierId(null)}>{t('unassigned')}</Button>{suppliers.data?.items.map(row => <Button key={row.id} selected={supplierId === row.id} onPress={() => setSupplierId(row.id)}>{row.name}</Button>)}<Button disabled={supplierPage === 1} onPress={() => setSupplierPage(supplierPage - 1)}>{t('previous')}</Button><Button disabled={!suppliers.data || supplierPage * 20 >= suppliers.data.pagination.total} onPress={() => setSupplierPage(supplierPage + 1)}>{t('next')}</Button>
 <Form schema={inventoryCreateSchema} defaults={{ name: '', sku: '', category: '', manufacturer: '', location: '', quantity: 0, purchasePriceMinor: 0, salePriceMinor: 0, minimumQuantity: 0 }} fields={['name', 'sku', 'category', 'manufacturer', 'location'].map(key => [key]).concat(['purchasePriceMinor', 'salePriceMinor', 'minimumQuantity'].map(key => [key, true]))} send={data => session.request({ method: 'POST', url: '/api/v1/inventory', data: { ...data, supplierId } })} saved={finish} /></>}
 {current && <View><Feedback query={detail} /><Label>{current.name} · {current.category} · {current.manufacturer} · {current.location} · {current.supplier?.name}</Label><Label>{t('quantity')}: {current.quantity} · {t('minimumQuantity')}: {current.minimumQuantity}</Label><Label>{t('purchasePriceMinor')}: {money(current.purchasePriceMinor)} · {t('salePriceMinor')}: {money(current.salePriceMinor)}</Label><Label>{t('stockValueMinor')}: {money(current.stockValueMinor)}</Label>
 <Feedback query={history} />{history.data?.items.map(row => <Label key={row.id}>{date(row.createdAt)} · {t(row.type)} · {row.quantity} · {row.reason} · {t('stockValueMinor')}: {money(row.valueDeltaMinor)}</Label>)}<Button disabled={historyPage === 1} onPress={() => setHistoryPage(historyPage - 1)}>{t('previous')}</Button><Button disabled={!history.data || historyPage * 20 >= history.data.pagination.total} onPress={() => setHistoryPage(historyPage + 1)}>{t('next')}</Button>
 {admin && <><Button onPress={() => setMode('movement')}>{t('RECEIPT')} / {t('ADJUSTMENT')}</Button>{mode === 'movement' && <Movement key={selected.id} item={current} org={org} done={finish} />}</>}
 </View>}
 </Screen>;
}

export default function InventoryScreen() {
 const { identity } = useSession();
 return identity ? <Inventory key={`${identity.organization.id}:${identity.membership.role}`} identity={identity} /> : <Screen><State kind="loading" /></Screen>;
}
