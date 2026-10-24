/* global console, process */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {db,fixture,dir,call,save} from './common.mjs';
const value={repairs:await db.repairOrder.count(),payments:await db.payment.count(),reservations:await db.stockReservation.count(),history:await db.repairStatusHistory.findMany({where:{repairOrderId:fixture.order.id},orderBy:{createdAt:'asc'}}),finances:(await call('GET','/repairs/'+fixture.pendingOrder.id+'/finances')).data};
if(process.argv[2]==='before')save('restart-before',value);
else{const before=JSON.parse(fs.readFileSync(dir+'/restart-before.json'));assert.deepEqual(JSON.parse(JSON.stringify(value)),before);assert.equal((await call('GET','/repairs/'+fixture.order.id)).status,200);save('restart',{passed:true,counts:{repairs:value.repairs,payments:value.payments,reservations:value.reservations},historyAndLedgerUnchanged:true,existingSessionAuthenticated:true});console.log('PASS: actual API process restart; committed data, repair history and auth retained');}
await db.$disconnect();
