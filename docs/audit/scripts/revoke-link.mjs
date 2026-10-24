/* global console */
import assert from 'node:assert/strict';
import {db,fixture,call,save} from './common.mjs';
const response=await call('DELETE','/repairs/'+fixture.order.id+'/tracking-links/'+fixture.tracking.token);
assert.equal(response.status,204);
const view=await call('GET','/public/tracking/'+fixture.tracking.token+'/portal',undefined,null);
assert.equal(view.status,404);
save('capability-cleanup',{trackingRevoked:true,portalStatus:404,screenshotQrNoLongerAuthorizes:true});
await db.$disconnect();console.log('PASS: tracking QR capability revoked and REST denial confirmed');
