/* global Buffer, URL, console, fetch */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import {db,env,fixture,call,save} from './common.mjs';
import {createApp} from '../../../services/api/src/app.js';
import {createLogger} from '../../../services/api/src/logger.js';
import {createRecoveryMailer} from '../../../services/api/src/modules/auth/mail.js';
import {createAttachmentService} from '../../../services/api/src/modules/attachments/service.js';
import {createStorage} from '../../../services/api/src/modules/attachments/storage.js';
const results={checks:[],findings:[]};
function check(name,pass,detail){results.checks.push({name,pass,detail});assert.ok(pass,name);}
const login=await call('POST','/auth/login',{email:fixture.owner.user.email,password:fixture.password},null);assert.equal(login.status,200);
const actor=login.data;
const decoded=jwt.decode(actor.accessToken);
const none=Buffer.from(JSON.stringify({alg:'none',typ:'JWT'})).toString('base64url')+'.'+Buffer.from(JSON.stringify(decoded)).toString('base64url')+'.';
for(const [name,token] of [['alg none',none],['wrong audience',jwt.sign({...decoded,aud:'other'},env.JWT_ACCESS_SECRET)],['expired',jwt.sign({...decoded,exp:1},env.JWT_ACCESS_SECRET)]])check('JWT '+name,(await call('GET','/auth/me',undefined,{accessToken:token})).status===401);
const rotated=await call('POST','/auth/refresh',{refreshToken:actor.refreshToken},null);check('Refresh rotation',rotated.status===200);
check('Refresh replay rejected',(await call('POST','/auth/refresh',{refreshToken:actor.refreshToken},null)).status===401);
check('Replay revokes rotated session',(await call('GET','/auth/me',undefined,rotated.data)).status===401);
const injected=await call('GET','/repairs/workspace?search='+encodeURIComponent("' OR 1=1; --"));check('SQL injection remains literal',injected.status===200&&injected.data.items.length===0);
const foreignHeader='Bearer '+fixture.foreign.accessToken;
const storage=createStorage(env);
const bytes=await sharp({create:{width:80,height:60,channels:3,background:'#336699'}}).png().toBuffer();
const attachments=createAttachmentService(db,env.JWT_ACCESS_SECRET,storage);
const ownerHeader='Bearer '+fixture.owner.accessToken;
const photo=await attachments.upload(ownerHeader,fixture.order.id,randomUUID(),bytes,'image/png');
const row=await db.attachment.findUniqueOrThrow({where:{id:photo.id}});
let denied=false;try{await attachments.download(foreignHeader,fixture.order.id,photo.id);}catch(e){denied=e.status===404;}check('Foreign attachment denial',denied);
const publicResponse=await fetch(await storage.sign(row.objectKey));check('Actual private S3 presigned bytes',publicResponse.status===200);
const anonUrl=new URL(publicResponse.url);anonUrl.search='';check('S3 unsigned object is private',(await fetch(anonUrl)).status===403);
// Real external boundary failure window: delete succeeds, DB transaction is aborted
// by an invalidated session. All bytes/rows belong exclusively to this audit.
const temp=(await call('POST','/auth/login',{email:fixture.owner.user.email,password:fixture.password},null)).data;
const interrupted=createAttachmentService(db,env.JWT_ACCESS_SECRET,{...storage,async remove(key){await storage.remove(key);assert.equal((await call('POST','/auth/logout',{},temp)).status,200);}});
let failure;try{await interrupted.revoke('Bearer '+temp.accessToken,fixture.order.id,photo.id);}catch(e){failure=e.status;}
const after=await db.attachment.findUniqueOrThrow({where:{id:photo.id}});const missing=(await fetch(await storage.sign(row.objectKey))).status;
results.findings.push({id:'AUD-001',scenario:'S3 delete succeeds; session revoked before DB transaction',failedStatus:failure,metadataStillActive:after.revokedAt===null,objectStatus:missing});
check('Reproduced non-atomic revoke',failure===401&&after.revokedAt===null&&missing===404);
// Restore only synthetic audit object from the retained normalized bytes.
await storage.put(row.objectKey,await sharp(bytes).jpeg().toBuffer());check('Synthetic object restored',(await fetch(await storage.sign(row.objectKey))).status===200);
// A real loopback SMTP outage, no mocked mail transport.
const testApp=createApp({prisma:db,logger:createLogger('silent'),jwtAccessSecret:env.JWT_ACCESS_SECRET,recoveryMailer:createRecoveryMailer({SMTP_HOST:'127.0.0.1',SMTP_PORT:'1'})});
const server=testApp.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const recovery=async email=>{const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/auth/forgot-password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email})});return r.status;};
const existing=await recovery(fixture.owner.user.email),absent=await recovery('audit-absent-'+randomUUID()+'@example.test');
results.findings.push({id:'AUD-002',scenario:'SMTP outage account oracle',knownStatus:existing,unknownStatus:absent});check('Recovery outage difference reproduced',existing===503&&absent===202);
await new Promise(r=>server.close(r));
const bad=createApp({prisma:db,logger:createLogger('silent'),jwtAccessSecret:'short'}).listen(0,'127.0.0.1');await new Promise(r=>bad.once('listening',r));
const badOrigin='http://127.0.0.1:'+bad.address().port;
const health=await fetch(badOrigin+'/health');const auth=await fetch(badOrigin+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:fixture.owner.user.email,password:fixture.password})});
results.findings.push({id:'AUD-003',scenario:'Short JWT secret not rejected by configuration',health:health.status,login:auth.status});check('Health false readiness reproduced',health.status===200&&auth.status===500);
await new Promise(r=>bad.close(r));save('security-extra',results);await db.$disconnect();console.log('PASS',results.checks.length,'security/reliability assertions; confirmed findings',results.findings.map(f=>f.id));
