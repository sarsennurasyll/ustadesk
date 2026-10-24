/* global console, process, setTimeout */
import {performance} from 'node:perf_hooks';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {io} from 'socket.io-client';
import {db,env,fixture,call,save} from './common.mjs';
import {attachSynchronization} from '../../../services/api/src/modules/synchronization/socket.js';
import {createReportService} from '../../../services/api/src/modules/reports/service.js';
const result={environment:'M1 / 8 GB, local Docker PostgreSQL, concurrent emulator; descriptive non-production benchmark',samples:[]};
let queries=0;db.$on('query',()=>queries++);
async function measure(name,fn,n=15){
 await fn();const samples=[];queries=0;const memory=process.memoryUsage().heapUsed;
 for(let i=0;i<n;i++){const t=performance.now();await fn();samples.push(performance.now()-t);}
 samples.sort((a,b)=>a-b);const row={name,n,p50Ms:+samples[Math.floor(n*.5)].toFixed(2),p95Ms:+samples[Math.ceil(n*.95)-1].toFixed(2),maxMs:+samples.at(-1).toFixed(2),queries,heapDeltaBytes:process.memoryUsage().heapUsed-memory};result.samples.push(row);return row;
}
const organizationId=fixture.foreign.organization.id;
const customer=await db.customer.create({data:{organizationId,name:'Synthetic performance',phone:'+12025550198',email:'performance@example.test'}});
const device=await db.device.create({data:{organizationId,customerId:customer.id,type:'Laptop',manufacturer:'Synthetic',model:'Benchmark'}});
const reports=createReportService(db,env.JWT_ACCESS_SECRET),header='Bearer '+fixture.foreign.accessToken;
await measure('financial / empty tenant',()=>reports.financial(header));
for(const size of [100,1000]){
 const count=await db.repairOrder.count({where:{organizationId}});
 await db.repairOrder.createMany({data:Array.from({length:size-count},(_,i)=>({organizationId,customerId:customer.id,deviceId:device.id,requestId:randomUUID(),fingerprint:'audit-benchmark',number:'AUD'+String(count+i).padStart(10,'0'),reportedIssue:i%10===0?'Synthetic needle123 connector':'Synthetic benchmark data',status:'DELIVERED',preliminaryPriceMinor:100000}))});
 await measure('financial / '+size+' orders',()=>reports.financial(header));
 for(const path of ['/repairs/workspace?page=1&pageSize=20','/repairs/workspace?page=1&pageSize=20&search=needle123','/repairs/workspace?page=40&pageSize=20'])await measure(size+' orders: GET '+path,async()=>{const response=await call('GET',path,undefined,fixture.foreign);if(response.status!==200)throw new Error('benchmark HTTP '+response.status);});
}
await db.$executeRaw`ANALYZE "RepairOrder"`;
const plan=await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT id FROM "RepairOrder" WHERE "organizationId"=${organizationId}::uuid AND (number ILIKE '%needle123%' OR "reportedIssue" ILIKE '%needle123%') ORDER BY "acceptedAt" DESC,id ASC LIMIT 20`;
result.searchPlan=plan;
const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
const closeSync=attachSynchronization(server,{prisma:db,secret:env.JWT_ACCESS_SECRET});
const sockets=[];for(let i=0;i<5;i++){const socket=io('http://127.0.0.1:'+server.address().port,{transports:['websocket'],auth:{accessToken:fixture.foreign.accessToken}});sockets.push(socket);await new Promise((resolve,reject)=>{socket.once('sync:ready',resolve);socket.once('connect_error',reject);});}
await new Promise(r=>setTimeout(r,1200));queries=0;const started=performance.now();await new Promise(r=>setTimeout(r,5000));result.idleSockets={clients:5,durationMs:performance.now()-started,queries,queriesPerSecond:queries/5};
for(const socket of sockets)socket.disconnect();await closeSync();if(server.listening)await new Promise(r=>server.close(r));
result.finalMemory=process.memoryUsage();save('performance',result);await db.$disconnect();console.log(JSON.stringify(result.samples));console.log('Idle socket query counts',result.idleSockets);
