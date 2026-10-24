/* global URL, console, fetch, process */
import fs from 'node:fs';
import {PrismaClient} from '@prisma/client';
import {createApp} from '../../../services/api/src/app.js';
import {createLogger} from '../../../services/api/src/logger.js';
const root=process.cwd(),dir=root+'/.codex-progress/tmp/audit-20261024';
const runtime=Object.fromEntries(fs.readFileSync(root+'/.codex-progress/runtime.env','utf8').trim().split('\n').map(row=>[row.slice(0,row.indexOf('=')),row.slice(row.indexOf('=')+1)]));
const state=JSON.parse(fs.readFileSync(dir+'/server.json'));const url=new URL(runtime.TEST_DATABASE_URL);url.searchParams.set('schema',state.schema);
const db=new PrismaClient({datasources:{db:{url:url.href}}});
const app=createApp({prisma:db,logger:createLogger('silent'),jwtAccessSecret:runtime.JWT_ACCESS_SECRET});
const routes=[];
function walk(stack){for(const layer of stack){if(layer.route){for(const method of Object.keys(layer.route.methods)){const p=layer.route.path;routes.push({method:method.toUpperCase(),path:p==='/health'?p:'/api/v1'+p});}}else if(layer.handle?.stack)walk(layer.handle.stack);}}
walk(app.router.stack);await db.$disconnect();
const openapi=JSON.parse(fs.readFileSync(root+'/docs/openapi.json'));const documented=[];
for(const [path,item] of Object.entries(openapi.paths))for(const method of Object.keys(item))if(['get','post','patch','put','delete','options','head'].includes(method))documented.push({method:method.toUpperCase(),path});
const normalize=p=>p.replace(/:[A-Za-z]+|\{[^}]+\}/g,'*');const key=r=>r.method+' '+normalize(r.path);
const missing=routes.filter(r=>!documented.some(d=>key(d)===key(r)));const extra=documented.filter(d=>!routes.some(r=>key(r)===key(d)));
const requests=[];
for(const route of routes){
 const path=route.path.replace(/:token\b/g,'0'.repeat(64)).replace(/:kind\b/g,'photos').replace(/:[A-Za-z]+/g,'11111111-1111-4111-8111-111111111111');
 const response=await fetch(state.origin+path,{method:route.method,headers:['GET','HEAD'].includes(route.method)?{}:{'Content-Type':'application/json'},body:['GET','HEAD'].includes(route.method)?undefined:'{}'});
 requests.push({...route,status:response.status,noStore:response.headers.get('cache-control'),nosniff:response.headers.get('x-content-type-options'),cors:response.headers.get('access-control-allow-origin')});
 const wrong=await fetch(state.origin+path,{method:'PUT',headers:{'Content-Type':'application/json'},body:'{}'});requests.at(-1).unsupportedPut=wrong.status;
}
fs.writeFileSync(dir+'/api-inventory.json',JSON.stringify({registered:routes.length,documented:documented.length,missing,extra,routes:requests},null,2));
console.log('Routes:',routes.length,'OpenAPI:',documented.length,'undocumented:',missing.length,'documented-not-registered:',extra.length,'500s:',requests.filter(r=>r.status>=500).length);
