/* global Buffer, console, process */
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {S3Client,ListObjectsV2Command,CreateBucketCommand,GetObjectCommand,PutObjectCommand,GetBucketPolicyCommand} from '@aws-sdk/client-s3';
import {restoreDrill} from '../../../scripts/operations/restore-drill.js';
import {createDocumentService} from '../../../services/api/src/modules/documents/service.js';
import {db,env,fixture,url,state,save} from './common.mjs';
const client=new S3Client({endpoint:env.S3_ENDPOINT,region:env.S3_REGION||'us-east-1',forcePathStyle:true,credentials:{accessKeyId:env.S3_ACCESS_KEY_ID,secretAccessKey:env.S3_SECRET_ACCESS_KEY}});
const backupBucket='ustadesk-audit-restore-'+randomUUID().slice(0,8);
await client.send(new CreateBucketCommand({Bucket:backupBucket}));
let policyAbsent=false;try{await client.send(new GetBucketPolicyCommand({Bucket:backupBucket}));}catch(e){policyAbsent=['NoSuchBucketPolicy','NoSuchPolicy'].includes(e.name);}assert.ok(policyAbsent);
// Quiescent synthetic document/photo writers. Running scheduler may change inbox only.
const objects=[];let token;
do{
 const page=await client.send(new ListObjectsV2Command({Bucket:state.bucket,ContinuationToken:token}));
 for(const row of page.Contents??[]){const source=await client.send(new GetObjectCommand({Bucket:state.bucket,Key:row.Key}));const bytes=Buffer.from(await source.Body.transformToByteArray());await client.send(new PutObjectCommand({Bucket:backupBucket,Key:row.Key,Body:bytes,ContentType:source.ContentType,CacheControl:'private, no-store'}));objects.push({key:row.Key,sha256:createHash('sha256').update(bytes).digest('hex'),size:bytes.length});}
 token=page.NextContinuationToken;
}while(token);
const restored=await restoreDrill(url.href);const target=new PrismaClient({datasources:{db:{url:restored.url}}});
const documents=await target.document.findMany(),photos=await target.attachment.findMany({where:{revokedAt:null}});
const references=[...documents,...photos];
for(const row of references){const key=row.storageKey??row.objectKey;const data=await client.send(new GetObjectCommand({Bucket:backupBucket,Key:key}));const bytes=Buffer.from(await data.Body.transformToByteArray());const hash=createHash('sha256').update(bytes).digest('hex');assert.equal(hash,objects.find(o=>o.key===key).sha256);if(row.sha256)assert.equal(hash,row.sha256);}
assert.equal(await target.repairOrder.count(),await db.repairOrder.count());
Object.assign(process.env,env,{S3_BUCKET:backupBucket});
const service=createDocumentService(target,env.JWT_ACCESS_SECRET);
// Actual restored DB ACL + restored S3 bytes, with original synthetic identity.
const downloaded=await service.download('Bearer '+fixture.owner.accessToken,fixture.pdfs[0].id);assert.ok(downloaded.subarray(0,4).toString()==='%PDF');
save('restore',{passed:true,newDatabase:restored.name,newPrivateBucket:backupBucket,objectCount:objects.length,documentReferences:documents.length,photoReferences:photos.length,verifiedReferenceHashes:references.length,restoredRepairCount:await target.repairOrder.count(),sourceIntact:true,downloadAclAndPdf:true,scope:'Quiescent synthetic file writers; separate new DB and bucket, no source data removed or overwritten. Not a production point-in-time/continuous-write restore guarantee.'});
await target.$disconnect();await db.$disconnect();console.log('PASS: isolated PostgreSQL + private S3 restore;',references.length,'reference/hash checks');
