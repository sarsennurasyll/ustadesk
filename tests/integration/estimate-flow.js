import { randomUUID } from 'node:crypto';
export function estimateScenario(h) {
 const transition = (id, status, extra = {}) => h.call(h.actor, 'post', '/repairs/' + id + '/transitions', { status, ...extra });
 const input = id => ({ repairOrderId: id, items: [{ type: 'LABOR', description: 'Synthetic labor', quantity: 3, unitPriceMinor: 101 }, { type: 'PART', description: 'Synthetic part', quantity: 2, unitPriceMinor: 1099 }], risk: 'Synthetic risk', expiresAt: new Date(Date.now() + 86400000).toISOString(), requestId: randomUUID() });
 async function draft() {
  const order = (await h.create({ assignedMemberId: h.member.id })).body.data;
  await transition(order.id, 'DIAGNOSIS');
  const diagnostic = (await h.call(h.technician, 'post', '/diagnostics', { repairOrderId: order.id, findings: 'Synthetic findings', outcome: 'REPAIRABLE', requestId: randomUUID() })).body.data;
  const payload = input(order.id);
  const estimate = (await h.call(h.technician, 'post', '/estimates', payload)).body.data;
  return { order, diagnostic, estimate, payload };
 }
 async function issue(scenario) {
  await transition(scenario.order.id, 'AWAITING_APPROVAL');
  return (await h.call(h.actor, 'post', '/approvals', { repairOrderId: scenario.order.id, estimateId: scenario.estimate.id, version: scenario.estimate.version, requestId: randomUUID() })).body.data;
 }
 const publicCall = (row, method = 'get', body) => h.call(null, method, '/public/approvals/' + row.id + (method === 'post' ? '/decision' : ''), body).set('X-Approval-Token', row.token);
 const decision = (version, action = 'APPROVE') => ({ version, requestId: randomUUID(), decision: action, confirmed: true, comment: 'Synthetic explicit decision' });
 return { draft, input, issue, transition, publicCall, decision };
}
