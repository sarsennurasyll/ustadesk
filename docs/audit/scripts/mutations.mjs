/* global console, process */
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {dir,runtime,db,save} from './common.mjs';
await db.$disconnect();
const root=process.cwd();
const cases=[
 ['M1','workflow.js',"if (role === 'TECHNICIAN' &&",'if (false &&','technician delivery/rollback authorization'],
 ['M2','workflow.js',"if (rollback && !input.reason?.trim())",'if (false)','rollback reason validation'],
 ['M3','workflow.js','if (input.expectedStatus && input.expectedStatus !== from)','if (false)','stale status conflict'],
 ['M4','payments.js',"net = minor(payments) - minor(refunds)","net = minor(payments) + minor(refunds)",'refund sign'],
 ['M5','payments.js','total = gross - discount','total = gross + discount','discount sign'],
];
const results=[];
for(const [id,module,needle,replacement,meaning] of cases){
 const relative=module==='workflow.js'?'services/api/src/modules/repairs/workflow.js':'services/api/src/modules/payments/service.js';const original=root+'/'+relative;const source=fs.readFileSync(original,'utf8');if(!source.includes(needle))throw new Error('Mutation target missing');
 const changed=source.replace(needle,replacement);const config=dir+'/vitest-mutant.config.mjs';
 fs.writeFileSync(config,`import {defineConfig} from 'vitest/config';import {isolatedTestUrl} from '${root}/tests/integration/test-schema-url.js';const url=isolatedTestUrl(process.env.TEST_DATABASE_URL);export default defineConfig({plugins:[{name:'audit-in-memory-mutation',enforce:'pre',load(id){if(id===${JSON.stringify(original)})return ${JSON.stringify(changed)};}}],test:{environment:'node',include:['tests/unit/workflow.test.js','tests/unit/payments.test.js','tests/tasks/task-04-02.test.js','tests/tasks/task-06-03.test.js'],env:{TEST_DATABASE_URL:url},globalSetup:['${root}/tests/integration/prepare-test-schema.js']}});`);
 const result=spawnSync(process.execPath,['node_modules/vitest/vitest.mjs','run','--config',config,'--maxWorkers=2','--reporter=json','--outputFile='+dir+'/mutation-'+id+'.json'],{cwd:root,env:{...process.env,...runtime,PATH:'/opt/homebrew/opt/node@24/bin:'+process.env.PATH,NODE_ENV:'test',NOTIFICATIONS_EXTERNAL_ENABLED:'false'},timeout:120000,encoding:'utf8'});
 fs.writeFileSync(dir+'/mutation-'+id+'.log',result.stdout+'\n'+result.stderr);let parsed;try{parsed=JSON.parse(fs.readFileSync(dir+'/mutation-'+id+'.json'));}catch{/* Missing result is recorded as tooling failure, never a killed mutant. */}
 results.push({id,meaning,source:relative,exit:result.status,error:result.error?.code??null,killed:result.status===1&&parsed?.numFailedTests>0,failedTests:parsed?.numFailedTests,passedTests:parsed?.numPassedTests});
}
save('mutations',{scope:'Five in-memory mutants, existing unit workflow/payments and tasks 04-02/06-03 only. Not whole-project mutation coverage.',results});console.log(JSON.stringify(results));
