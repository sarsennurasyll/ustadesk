// Presentation only; server permissions and validation remain authoritative.
export function approvalState(row, estimate, now = Date.now()) {
 if (row.decision) return row.decision;
 if (row.revokedAt) return 'approvalRevoked';
 if (estimate && (row.estimateId !== estimate.id || row.version !== estimate.version)) return 'approvalStale';
 if (Date.parse(row.expiresAt) <= now) return 'approvalExpired';
 return 'approvalPending';
}
export function estimateFlow(order, diagnostic, estimate, approval, now = Date.now()) {
 let hint = 'flowStatus', targets = [];
 if (order.status === 'ACCEPTED') { hint = 'flowDiagnose'; targets = ['DIAGNOSIS']; }
 if (order.status === 'DIAGNOSIS') {
  hint = !diagnostic ? 'flowFindings' : !estimate ? 'flowEstimate' : Date.parse(estimate.expiresAt) <= now ? 'flowExpired' : 'flowSend';
  if (diagnostic && estimate && Date.parse(estimate.expiresAt) > now) targets = ['AWAITING_APPROVAL'];
 }
 if (order.status === 'AWAITING_APPROVAL') {
  const state = approval && estimate && approval.estimateId === estimate.id && approval.version === estimate.version ? approvalState(approval, estimate, now) : null;
  hint = state === 'APPROVE' ? 'flowApproved' : state === 'REJECT' ? 'flowRejected' : state === 'CLARIFICATION' ? 'flowClarify' : estimate && Date.parse(estimate.expiresAt) <= now ? 'flowExpired' : 'flowAwait';
  targets = state === 'APPROVE' ? ['AWAITING_PARTS', 'IN_REPAIR'] : state === 'REJECT' ? ['DECLINED', 'DIAGNOSIS'] : ['DIAGNOSIS'];
  const requirement = order.approvalRequirement;
  if (requirement && (!requirement.required || requirement.satisfied)) {
   hint = requirement.source === 'STAFF_VERBAL' ? 'flowVerbalApproved' : requirement.satisfied ? 'flowApproved' : 'flowPolicyReady';
   targets = ['AWAITING_PARTS', 'IN_REPAIR'];
  } else if (requirement?.required && !requirement.satisfied && state === 'APPROVE') {
   hint = 'flowAwait'; targets = ['DIAGNOSIS'];
  }
 }
 return { hint, targets: targets.filter(status => order.availableTransitions.some(row => row.status === status && !row.blockedBy)) };
}
// Retain the key after an uncertain transport outcome; clear only on success.
export function createDraftRequest(request, uuid) {
 let attempt;
 return {
  async send(url, data) {
   const fingerprint = JSON.stringify({ url, data });
   if (attempt?.fingerprint !== fingerprint) attempt = { fingerprint, requestId: uuid() };
   const result = await request({ method: 'post', url, data: { ...data, requestId: attempt.requestId } });
   attempt = undefined;
   return result;
  },
 };
}
