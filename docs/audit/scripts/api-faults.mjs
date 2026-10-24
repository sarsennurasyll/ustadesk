/* global URL, console, fetch */
import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
import {createApp} from '../../../services/api/src/app.js';
import {createLogger} from '../../../services/api/src/logger.js';
import {db,env,fixture,url,state,call,save} from './common.mjs';
const badUrl=new URL(url);badUrl.port='1';badUrl.searchParams.set('connect_timeout','1');
const unavailable=new PrismaClient({datasources:{db:{url:badUrl.href}}});
const server=createApp({prisma:unavailable,logger:createLogger('silent'),jwtAccessSecret:env.JWT_ACCESS_SECRET}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const origin='http://127.0.0.1:'+server.address().port;
const health=await fetch(origin+'/health');assert.equal(health.status,503);
const failed=await fetch(origin+'/api/v1/auth/me',{headers:{Authorization:'Bearer '+fixture.owner.accessToken}});const error=await failed.json();assert.equal(failed.status,500);assert.equal(error.error.code,'INTERNAL_ERROR');assert.equal(JSON.stringify(error).includes(badUrl.password),false);
await new Promise(r=>server.close(r));await unavailable.$disconnect();
const statuses=[];for(const path of ['/public/tracking/'+fixture.tracking.token+'/portal','/repairs/'+fixture.order.id+'/portal-files/photos/'+fixture.pdfs[0].id]){
 const documented=await fetch(state.origin+path,{method:path.includes('portal-files')?'PATCH':'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+fixture.owner.accessToken},body:path.includes('portal-files')?JSON.stringify({visible:true}):undefined});statuses.push(documented.status);assert.equal(documented.status,404);
}
const actual=await call('GET','/public/tracking/'+fixture.tracking.token+'/portal',undefined,null);assert.equal(actual.status,200);
save('api-faults',{passed:true,realUnreachableDb:{health:health.status,authenticatedRoute:failed.status,safeErrorEnvelope:true},openApiPrefixMismatch:{documentedPaths:statuses,actualTrackingPath:200}});await db.$disconnect();console.log('PASS: real unavailable PostgreSQL behavior and OpenAPI mismatch reproduced');
