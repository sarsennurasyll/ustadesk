/* global console, fetch, setTimeout */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {io} from 'socket.io-client';
import {db,state,fixture,call,save} from './common.mjs';
const result={checks:[]};const record=(name,details={})=>result.checks.push({name,...details});
const key=randomUUID(),body={repairOrderId:fixture.pendingOrder.id,amountMinor:10000,method:'CASH'};
const first=await fetch(state.origin+'/api/v1/payments',{method:'POST',headers:{Authorization:'Bearer '+fixture.admin.accessToken,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});assert.equal(first.status,201);await first.body.cancel();
const replay=await call('POST','/payments',body,fixture.admin,{'Idempotency-Key':key});assert.equal(replay.status,201);assert.equal(await db.payment.count({where:{organizationId:fixture.owner.organization.id,requestKey:key}}),1);record('Discarded HTTP response + replay produces one payment');
const collision=await call('POST','/payments',{...body,amountMinor:10001},fixture.admin,{'Idempotency-Key':key});assert.equal(collision.status,409);record('Same key changed payload denied');
// Last-unit race through real concurrent HTTP, fixture isolated from lifecycle stock.
const item=(await call('POST','/inventory',{name:'Synthetic concurrent',sku:'RACE-'+randomUUID().slice(0,8),purchasePriceMinor:100,salePriceMinor:200},fixture.admin)).data;
assert.equal((await call('POST','/stock-movements',{inventoryItemId:item.id,type:'RECEIPT',quantity:1,reason:'Synthetic race'},fixture.admin,{'Idempotency-Key':randomUUID()})).status,201);
const race=await Promise.all([1,2].map(()=>call('POST','/inventory/'+item.id+'/reservations',{repairOrderId:fixture.pendingOrder.id,quantity:1},fixture.technician,{'Idempotency-Key':randomUUID()})));assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);const stock=await db.inventoryItem.findUniqueOrThrow({where:{id:item.id}});assert.equal(stock.reservedQuantity,1);record('Concurrent last unit reservation',{statuses:[201,409]});
// Compare socket hints with a mutation that has no repair outbox event.
const hints=[];const socket=io(state.origin,{transports:['websocket'],auth:{accessToken:fixture.owner.accessToken}});await new Promise((r,j)=>{socket.once('sync:ready',r);socket.once('connect_error',j);});socket.on('sync:invalidate',e=>hints.push({kind:e.kind,topics:e.topics}));await new Promise(r=>setTimeout(r,2000));hints.length=0;
const repair=(await call('POST','/repairs',{customerId:fixture.customer.id,deviceId:fixture.device.id,reportedIssue:'Synthetic realtime intake',requestId:randomUUID()},fixture.admin)).data;assert.ok(repair?.id);await new Promise(r=>setTimeout(r,3200));
const count=await db.notificationEvent.count({where:{repairOrderId:repair.id}});record('New unassigned intake realtime observation',{waitMs:3200,notificationEvents:count,hints:hints.length});result.realtimeGap=count===0&&hints.length===0;
// Client cannot subscribe/write rooms; cross-tenant handshake has live session membership.
const forbidden=await new Promise(r=>socket.emit('join',{organizationId:fixture.foreign.organization.id},r));assert.equal(forbidden.error.code,'FORBIDDEN');record('Socket client room/write rejected');
socket.disconnect();
save('reliability',result);await db.$disconnect();console.log('PASS',result.checks.length,'reliability probes; realtime intake gap:',result.realtimeGap);
