/* global Buffer, console, fetch, process, setTimeout */
// Independent HTTP audit fixtures; reserved synthetic identities, no real customers.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import sharp from 'sharp';
const root=process.cwd(), dir=root+'/.codex-progress/tmp/audit-20261024';
const {origin}=JSON.parse(fs.readFileSync(dir+'/server.json'));
const runtime=Object.fromEntries(fs.readFileSync(root+'/.codex-progress/runtime.env','utf8').trim().split('\n').map(r=>[r.slice(0,r.indexOf('=')),r.slice(r.indexOf('=')+1)]));
const checks=[];const id=randomUUID().slice(0,8),password='placeholder-audit-password-2026';
async function call(method,path,body,actor,expected=200,headers={}) {
 const r=await fetch(origin+(path==='/health'?path:'/api/v1'+path),{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(actor?{Authorization:'Bearer '+actor.accessToken}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
 const json=await r.json().catch(()=>null);checks.push({method,path:path.replace(/[a-f0-9-]{36,}/g,':id'),status:r.status,expected});
 assert.equal(r.status,expected,`${method} ${path.split('?')[0]}: expected ${expected}, got ${r.status} ${json?.error?.code??''}`);return json?.data;
}
const register=async(label)=>call('POST','/auth/register',{name:'Synthetic '+label,organizationName:'Audit Workshop '+label,email:`audit-${id}-${label}@example.test`,password},null,201);
const owner=await register('owner'),foreign=await register('foreign');
async function employee(label,role){
 const email=`audit-${id}-${label}@example.test`;
 await call('POST',`/organizations/${owner.organization.id}/invitations`,{email,role},owner,201);
 let token;
 for(let n=0;n<20&&!token;n++){
  const messages=await(await fetch(runtime.MAILPIT_URL+'/api/v1/search?query='+encodeURIComponent('to:'+email))).json();
  if(messages.messages?.length){const message=await(await fetch(runtime.MAILPIT_URL+'/api/v1/message/'+messages.messages[0].ID)).json();token=message.Text.match(/[A-Za-z0-9_-]{64}/)?.[0];}
  if(!token)await new Promise(r=>setTimeout(r,100));
 }
 assert.ok(token,'Local Mailpit invitation arrived');
 await call('POST','/invitations/accept',{token,name:'Synthetic '+label,password},null,200);
 return call('POST','/auth/login',{email,password});
}
const admin=await employee('admin','ADMINISTRATOR'),technician=await employee('technician','TECHNICIAN');
await call('GET','/organizations/'+owner.organization.id+'/members',undefined,technician,403);
const customer=await call('POST','/customers',{name:'Синтетический клиент / Жасанды клиент',phone:'+12025550198',email:`customer-${id}@example.test`,notes:'PRIVATE_AUDIT_SENTINEL'},admin,201);
const device=await call('POST','/devices',{customerId:customer.id,type:'Ноутбук',manufacturer:'Synthetic',model:'Audit <img src=x onerror=alert(1)> Қазақша long model',serialNumber:'AUDIT-'+id},admin,201);
const order=await call('POST','/repairs',{customerId:customer.id,deviceId:device.id,reportedIssue:'Synthetic charging failure; <script>window.__auditXss=1</script>',priority:'NORMAL',assignedMemberId:technician.membership.id,requestId:randomUUID(),expectedAt:new Date(Date.now()+86400000).toISOString()},admin,201);
await call('GET','/repairs/'+order.id,undefined,foreign,404);
await call('GET','/repairs/'+order.id,undefined,null,401);
await call('POST','/repairs/'+order.id+'/transitions',{status:'DELIVERED'},admin,409);
const transition=(status,actor=technician)=>call('POST','/repairs/'+order.id+'/transitions',{status},actor);
await transition('DIAGNOSIS');
await call('POST','/diagnostics',{repairOrderId:order.id,findings:'Synthetic connector requires replacement',outcome:'REPAIRABLE',requestId:randomUUID()},technician,201);
const estimate=await call('POST','/estimates',{repairOrderId:order.id,items:[{type:'LABOR',description:'Жөндеу / Ремонт / Repair',quantity:1,unitPriceMinor:350000},{type:'PART',description:'Synthetic connector',quantity:1,unitPriceMinor:200000}],expiresAt:new Date(Date.now()+86400000).toISOString(),requestId:randomUUID()},technician,201);
await transition('AWAITING_APPROVAL');
const approval=await call('POST','/approvals',{repairOrderId:order.id,estimateId:estimate.id,version:1,requestId:randomUUID()},admin,201);
const approvalToken=approval.url.split('#')[1];assert.ok(approvalToken);
const before=await call('GET','/public/approvals/'+approval.id,undefined,null,200,{'X-Approval-Token':approvalToken});assert.equal(before.decision,null);
await call('POST','/public/approvals/'+approval.id+'/decision',{version:1,decision:'APPROVE',confirmed:true,requestId:randomUUID()},null,200,{'X-Approval-Token':approvalToken});
await transition('AWAITING_PARTS');
const item=await call('POST','/inventory',{name:'Synthetic connector',sku:'AUDIT-'+id,purchasePriceMinor:100000,salePriceMinor:200000},admin,201);
await call('POST','/stock-movements',{inventoryItemId:item.id,type:'RECEIPT',quantity:1,reason:'Synthetic audit receipt'},admin,201,{'Idempotency-Key':randomUUID()});
const reservation=await call('POST','/inventory/'+item.id+'/reservations',{repairOrderId:order.id,quantity:1},technician,201,{'Idempotency-Key':randomUUID()});
await call('POST','/inventory/'+item.id+'/reservations',{repairOrderId:order.id,quantity:1},technician,409,{'Idempotency-Key':randomUUID()});
await transition('IN_REPAIR');
await call('POST','/reservations/'+reservation.reservationId+'/consume',{reason:'Synthetic installation'},technician,201,{'Idempotency-Key':randomUUID()});
await call('POST','/repairs/'+order.id+'/works',{description:'Synthetic repair verified',visibility:'PUBLIC'},technician,201);
await transition('QUALITY_CHECK');await transition('READY',admin);
await call('POST','/discounts',{repairOrderId:order.id,amountMinor:50000,reason:'Synthetic audit discount'},admin,201,{'Idempotency-Key':randomUUID()});
const paymentKey=randomUUID(),body={repairOrderId:order.id,amountMinor:250000,method:'CASH'};
const paid=await call('POST','/payments',body,admin,201,{'Idempotency-Key':paymentKey});
const replay=await call('POST','/payments',body,admin,201,{'Idempotency-Key':paymentKey});assert.equal(paid.id,replay.id);
await call('POST','/payments',{...body,amountMinor:250001},admin,409,{'Idempotency-Key':paymentKey});
await call('POST','/payments',body,admin,201,{'Idempotency-Key':randomUUID()});
await call('POST','/refunds',{paymentId:paid.id,amountMinor:10000,reason:'Synthetic audit refund'},admin,201,{'Idempotency-Key':randomUUID()});
await call('POST','/payments',{...body,amountMinor:10000,method:'KASPI_MANUAL'},admin,201,{'Idempotency-Key':randomUUID()});
await call('POST','/payments',body,technician,403,{'Idempotency-Key':randomUUID()});
assert.equal((await call('GET','/repairs/'+order.id+'/finances',undefined,admin)).debtMinor,'0');
const image=await sharp({create:{width:600,height:400,channels:3,background:'#4c8fb5'}}).png().toBuffer();
const uploaded=await fetch(origin+'/api/v1/repairs/'+order.id+'/attachments?requestId='+randomUUID(),{method:'POST',headers:{Authorization:'Bearer '+admin.accessToken,'Content-Type':'image/png'},body:image});assert.equal(uploaded.status,201);const photo=(await uploaded.json()).data;
await call('PATCH',`/repairs/${order.id}/portal-files/photos/${photo.id}`,{visible:true},admin);
fs.mkdirSync(dir+'/pdfs',{recursive:true});const pdfs=[];
for(const type of ['INTAKE','DIAGNOSTIC','ESTIMATE','WORK_COMPLETION','DELIVERY','WARRANTY'])for(const locale of ['ru','kk','en']){
 const pdf=await call('POST','/documents',{repairOrderId:order.id,type,locale,requestId:randomUUID()},admin,201);
 const bytes=Buffer.from(await(await fetch(origin+'/api/v1/documents/'+pdf.id+'/download',{headers:{Authorization:'Bearer '+admin.accessToken}})).arrayBuffer());assert.equal(bytes.subarray(0,4).toString(),'%PDF');
 fs.writeFileSync(dir+'/pdfs/'+type+'-'+locale+'.pdf',bytes);pdfs.push({id:pdf.id,type,locale,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
 if(type==='DELIVERY'&&locale==='ru')await call('PATCH',`/repairs/${order.id}/portal-files/documents/${pdf.id}`,{visible:true},admin);
}
const tracking=await call('POST','/repairs/'+order.id+'/tracking-links',{},admin,201);
await transition('DELIVERED',admin);
const portal=await call('GET','/public/tracking/'+tracking.token+'/portal');assert.equal(portal.status,'DELIVERED');assert.equal(JSON.stringify(portal).includes('PRIVATE_AUDIT_SENTINEL'),false);
const finances=await call('GET','/reports/financial',undefined,admin);assert.equal(finances.revenueMinor,'500000');assert.equal(finances.costMinor,'100000');assert.equal(finances.grossProfitMinor,'400000');assert.equal(finances.debtMinor,'0');
const stock=await call('GET','/reports/stock-reconciliation',undefined,admin);assert.equal(stock.items.find(row=>row.id===item.id).reconciled,true);
for(const suffix of ['', '/diagnostics','/estimates','/finances','/reservations','/attachments'])await call('GET','/repairs/'+order.id+suffix,undefined,foreign,404);
await call('POST','/payments',body,foreign,404,{'Idempotency-Key':randomUUID()});
const pending=await call('POST','/repairs',{customerId:customer.id,deviceId:device.id,reportedIssue:'Synthetic browser approval audit',assignedMemberId:technician.membership.id,requestId:randomUUID()},admin,201);
await call('POST','/repairs/'+pending.id+'/transitions',{status:'DIAGNOSIS'},technician);
const pendingEstimate=await call('POST','/estimates',{repairOrderId:pending.id,items:[{type:'LABOR',description:'Synthetic browser approval',quantity:1,unitPriceMinor:123450}],expiresAt:new Date(Date.now()+86400000).toISOString()},technician,201);
await call('POST','/repairs/'+pending.id+'/transitions',{status:'AWAITING_APPROVAL'},technician);
const browserApproval=await call('POST','/approvals',{repairOrderId:pending.id,estimateId:pendingEstimate.id,version:1,requestId:randomUUID()},admin,201);
fs.writeFileSync(dir+'/private-fixture.json',JSON.stringify({password,owner,foreign,admin,technician,customer,device,order,item,tracking,approval:browserApproval,pendingOrder:pending,pdfs}),{mode:0o600});
fs.writeFileSync(dir+'/business-flow.json',JSON.stringify({passed:true,httpChecks:checks.length,checks,finances,stockReconciled:true,pdfs:pdfs.map(({type,locale,size,sha256})=>({type,locale,size,sha256}))},null,2));
console.log('PASS: independent business lifecycle, 2 organizations, actual invitations/Mailpit, PDF x18, totals and negative cases;',checks.length,'HTTP assertions');
