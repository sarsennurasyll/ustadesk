/* global Buffer, URL, fetch, process */
import fs from 'node:fs';
import {PrismaClient} from '@prisma/client';
export const dir=process.cwd()+'/.codex-progress/tmp/audit-20261024';
export const runtime=Object.fromEntries(fs.readFileSync('.codex-progress/runtime.env','utf8').trim().split('\n').map(r=>[r.slice(0,r.indexOf('=')),r.slice(r.indexOf('=')+1)]));
export const state=JSON.parse(fs.readFileSync(dir+'/server.json'));
export const fixture=JSON.parse(fs.readFileSync(dir+'/private-fixture.json'));
for(const name of ['owner','foreign','admin','technician']) {
 const claims=JSON.parse(Buffer.from(fixture[name].accessToken.split('.')[1],'base64url'));
 if(claims.exp*1000<Date.now()+120000) {
  const response=await fetch(state.origin+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:fixture[name].user.email,password:fixture.password})});
  if(response.status!==200)throw new Error('Audit fixture session renewal failed: '+response.status);
  fixture[name]=(await response.json()).data;
 }
}
fs.writeFileSync(dir+'/private-fixture.json',JSON.stringify(fixture),{mode:0o600});
export const url=new URL(runtime.TEST_DATABASE_URL);url.searchParams.set('schema',state.schema);
export const env={...runtime,DATABASE_URL:url.href,TEST_DATABASE_URL:url.href,NODE_ENV:'test',S3_BUCKET:state.bucket,NOTIFICATIONS_EXTERNAL_ENABLED:'false'};
export const db=new PrismaClient({datasources:{db:{url:url.href}},log:[{level:'query',emit:'event'}]});
export async function call(method,path,body,actor=fixture.owner,headers={}) {
 const response=await fetch(state.origin+(path==='/health'?path:'/api/v1'+path),{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(actor?{Authorization:'Bearer '+actor.accessToken}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
 const json=await response.json().catch(()=>null);return {status:response.status,json,data:json?.data};
}
export function save(name,value){fs.writeFileSync(dir+'/'+name+'.json',JSON.stringify(value,null,2));}
