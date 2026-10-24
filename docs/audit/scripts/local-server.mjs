/* global URL, console, process */
// Audit-only local server. Never uses development or production data.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root=process.cwd(), evidence=path.join(root,'.codex-progress/tmp/audit-20261024');
const runtime=Object.fromEntries(fs.readFileSync(path.join(root,'.codex-progress/runtime.env'),'utf8').trim().split('\n').map(row=>[row.slice(0,row.indexOf('=')),row.slice(row.indexOf('=')+1)]));
const {isolatedTestUrl}=await import(pathToFileURL(path.join(root,'tests/integration/test-schema-url.js')));
const {prepareTestSchema}=await import(pathToFileURL(path.join(root,'tests/integration/prepare-test-schema.js')));
let testUrl;
if(process.env.AUDIT_REUSE_SCHEMA==='1') {
 const previous=JSON.parse(fs.readFileSync(path.join(evidence,'server.json')));
 if(!/^test_run_[a-f0-9]{32}$/.test(previous.schema))throw new Error('Invalid audit schema');
 const value=new URL(runtime.TEST_DATABASE_URL);value.searchParams.set('schema',previous.schema);testUrl=value.href;
} else {testUrl=isolatedTestUrl(runtime.TEST_DATABASE_URL);await prepareTestSchema(testUrl);}
const schema=new URL(testUrl).searchParams.get('schema'), bucket='ustadesk-audit-'+schema.slice(-12);
Object.assign(process.env,runtime,{DATABASE_URL:testUrl,TEST_DATABASE_URL:testUrl,NODE_ENV:'test',NOTIFICATIONS_EXTERNAL_ENABLED:'false',S3_BUCKET:bucket});
const {startServer}=await import(pathToFileURL(path.join(root,'services/api/src/server.js')));
const api=await startServer({...process.env,PORT:'3000',HOST:'127.0.0.1',LOG_LEVEL:'warn'});
fs.writeFileSync(path.join(evidence,'server.json'),JSON.stringify({pid:process.pid,origin:'http://127.0.0.1:3000',schema,bucket,port:api.server.address().port},null,2));
console.log('AUDIT_READY: isolated test schema; dedicated S3 bucket; loopback API; external notifications disabled');
