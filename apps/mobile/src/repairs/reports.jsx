import { useState } from 'react';
import { View } from 'react-native';
import { useRepairQuery, QueryFeedback } from './workplace.jsx';
import { Button, Label, State, useUI } from '../ui/kit.jsx';
export function Reports({ org }) {
 const { t, money } = useUI(), [page, setPage] = useState(1);
 const financial = useRepairQuery(org, ['financial-report'], '/api/v1/reports/financial');
 const stock = useRepairQuery(org, ['stock-reconciliation', page], '/api/v1/reports/stock-reconciliation?page=' + page);
 return <View><Label>{t('financialReports')}</Label><Label>{t('reportModel')}</Label>
 <Button onPress={() => Promise.all([financial.refetch(), stock.refetch()])}>{t('retry')}</Button>
 <QueryFeedback query={financial} />
 {financial.data && ['revenueMinor', 'costMinor', 'grossProfitMinor', 'workInProgressCostMinor', 'receiptsMinor', 'refundsMinor', 'netCashMinor', 'debtMinor', 'creditMinor'].map(key => <Label key={key}>{t(key === 'debtMinor' ? 'reportDebtMinor' : key === 'creditMinor' ? 'reportCreditMinor' : key)}: {money(financial.data[key])}</Label>)}
 <Label>{t('stockReconciliation')}</Label><QueryFeedback query={stock} />
 {stock.data?.items.length === 0 && <State kind="empty" />}
 {stock.data?.items.map(row => <View key={row.id}><Label>{row.name} · {row.sku} · {t(row.reconciled ? 'reconciled' : 'discrepancy')}</Label>
 <Label>{t('quantity')}: {row.quantity} / {row.ledgerQuantity}; {t('reservedQuantity')}: {row.reservedQuantity} / {row.ledgerReservedQuantity}</Label>
 <Label>{t('costMinor')}: {money(row.stockValueMinor)} / {money(row.ledgerValueMinor)}</Label></View>)}
 <Button disabled={page === 1} onPress={() => setPage(page - 1)}>{t('previous')}</Button>
 <Button disabled={!stock.data || page * stock.data.pagination.pageSize >= stock.data.pagination.total} onPress={() => setPage(page + 1)}>{t('next')}</Button>
 </View>;
}
