#!/usr/bin/env python3
"""Black-box HTTP checks, independent of model-written test suites."""
from __future__ import annotations
import argparse
import concurrent.futures
import datetime as dt
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from common import atomic, require, inside


class Probe:
    def __init__(self, root, stage, evidence):
        self.root, self.stage, self.evidence = root.resolve(), int(stage), evidence.resolve()
        from urllib.parse import urlparse
        url = urlparse(os.environ.get('TEST_DATABASE_URL', ''))
        require(url.scheme in ('postgresql', 'postgres') and url.hostname in ('127.0.0.1', 'localhost') and url.path == '/ustadesk_test', 'Dedicated loopback ustadesk_test database required')
        require(inside(self.root / '.local', self.evidence) and self.evidence.is_dir(), 'Evidence must be inside .local')
        self.uid = uuid.uuid4().hex[:12]
        self.env = os.environ.copy()
        if self.env.get('DATABASE_URL') != self.env.get('TEST_DATABASE_URL'):
            raise RuntimeError('Probe must use the dedicated test database')
        self.api = None
        self.log = None
        self.results = []
        self.base = ''

    def request(self, method, path, body=None, token=None, key=None):
        headers = {'Content-Type': 'application/json'}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        if key:
            headers['Idempotency-Key'] = key
        request = urllib.request.Request(self.base + path, data=json.dumps(body).encode() if body is not None else None,
                                         headers=headers, method=method)
        # Do not follow redirects to an external host. There is no external HTTP in this probe.
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None
        try:
            response = urllib.request.build_opener(NoRedirect).open(request, timeout=15)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            raw = response.read()
            content_type = response.headers.get('Content-Type', '')
            data = json.loads(raw) if 'json' in content_type and raw else None
            return response.status, data, raw, content_type

    def expect(self, method, path, statuses, body=None, token=None, key=None):
        status, data, raw, kind = self.request(method, path, body, token, key)
        if status not in statuses:
            raise RuntimeError(f'{method} {path.split("?")[0]}: expected {statuses}, got {status}')
        self.results.append({'method': method, 'route': path.split('?')[0], 'status': status})
        return data.get('data') if data else None

    def start(self):
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        self.env.update(PORT=str(port), HOST='127.0.0.1', NODE_ENV='test', NOTIFICATIONS_EXTERNAL_ENABLED='false')
        self.base = f'http://127.0.0.1:{port}'
        self.log = (self.evidence / 'probe-api.log').open('ab')
        self.api = subprocess.Popen(['node', 'services/api/src/server.js'], cwd=self.root, env=self.env,
                                    stdout=self.log, stderr=subprocess.STDOUT)
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            if self.api.poll() is not None:
                raise RuntimeError('API exited before health check; see probe-api.log')
            try:
                status, data, raw, kind = self.request('GET', '/health')
                if status == 200 and data and data.get('status') == 'ok' and data.get('database') == 'ok':
                    self.results.append({'check': 'live-api-postgresql-health', 'passed': True})
                    return
            except (OSError, ValueError, urllib.error.URLError):
                pass
            time.sleep(0.3)
        raise RuntimeError('API/real PostgreSQL health did not become ready')

    def close(self):
        if self.api and self.api.poll() is None:
            self.api.terminate()
            try:
                self.api.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.api.kill()
                self.api.wait()
        if self.log:
            self.log.close()
        self.api = self.log = None

    def run(self):
        self.start()
        if self.stage < 2:
            return
        prefix = '/api/v1'
        def register(label):
            return self.expect('POST', prefix + '/auth/register', [201], {
                'name': 'Automation ' + label, 'email': f'{label}-{self.uid}@example.test',
                'password': 'Local-Only-Test-' + self.uid + '!7', 'organizationName': 'UstaDesk test ' + label})
        first, other = register('owner'), register('other')
        token, other_token = first['accessToken'], other['accessToken']
        self.expect('GET', prefix + '/auth/me', [401])
        self.expect('GET', prefix + '/auth/me', [200], token=token)
        self.expect('GET', prefix + '/organizations/' + first['organization']['id'], [403,404], token=other_token)
        if self.stage < 3:
            return
        customer = self.expect('POST', prefix + '/customers', [201], {'name': 'Synthetic '+self.uid, 'phone': '+7701' + str(int(self.uid,16))[-7:].zfill(7)}, token)
        device = self.expect('POST', prefix + '/devices', [201], {'customerId': customer['id'], 'type':'SMARTPHONE', 'manufacturer':'Test', 'model':'Probe', 'serialNumber':self.uid}, token)
        self.expect('GET', prefix + '/customers/' + customer['id'], [403,404], token=other_token)
        if self.stage < 4:
            return
        repair = self.expect('POST', prefix + '/repairs', [201], {'customerId':customer['id'], 'deviceId':device['id'], 'reportedIssue':'Synthetic acceptance test', 'priority':'NORMAL'}, token)
        if repair.get('status') != 'ACCEPTED':
            raise RuntimeError('New repair must have ACCEPTED status')
        rid = repair['id']
        self.expect('GET', prefix + '/repairs/' + rid, [403,404], token=other_token)
        self.close()
        self.start()
        saved = self.expect('GET', prefix + '/repairs/' + rid, [200], token=token)
        if saved.get('id') != rid:
            raise RuntimeError('Repair did not persist across API restart')
        self.results.append({'check':'repair-survives-api-restart', 'passed':True})
        if self.stage < 5:
            return
        self.expect('POST', prefix + '/repairs/' + rid + '/transitions', [200], {'status':'DIAGNOSIS','comment':'Synthetic diagnostic start'}, token)
        self.expect('POST', prefix + '/diagnostics', [201], {'repairOrderId':rid, 'findings':'Synthetic diagnosis', 'outcome':'REPAIRABLE'}, token)
        expiry=(dt.datetime.now(dt.timezone.utc)+dt.timedelta(days=1)).isoformat()
        estimate = self.expect('POST', prefix + '/estimates', [201], {'repairOrderId':rid, 'items':[{'type':'LABOR','description':'Test work','quantity':1,'unitPriceMinor':10000}], 'expiresAt':expiry}, token)
        if estimate.get('totalMinor') != 10000:
            raise RuntimeError('Server estimate total must be 10000 minor units')
        if self.stage < 6:
            return
        item = self.expect('POST', prefix + '/inventory', [201], {'name':'Synthetic part', 'sku':'PROBE-'+self.uid, 'quantity':0, 'purchasePriceMinor':1000,'salePriceMinor':2000,'minimumQuantity':1}, token)
        item_id = item['id']
        receipt = {'inventoryItemId':item_id,'type':'RECEIPT','quantity':1,'reason':'Acceptance test'}
        receipt_key='receipt-'+self.uid
        a=self.expect('POST',prefix+'/stock-movements',[200,201],receipt,token,receipt_key)
        b=self.expect('POST',prefix+'/stock-movements',[200,201],receipt,token,receipt_key)
        if not a.get('id') or a['id'] != b.get('id'):
            raise RuntimeError('Repeated stock movement must return same record')
        second_device=self.expect('POST',prefix+'/devices',[201],{'customerId':customer['id'],'type':'SMARTPHONE','manufacturer':'Test','model':'Second probe','serialNumber':'second-'+self.uid},token)
        second_repair=self.expect('POST',prefix+'/repairs',[201],{'customerId':customer['id'],'deviceId':second_device['id'],'reportedIssue':'Concurrent stock probe','priority':'NORMAL'},token)
        competing_repairs=[rid,second_repair['id']]
        path=prefix+'/inventory/'+item_id+'/reservations'
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            futures=[pool.submit(self.request,'POST',path,{'repairOrderId':competing_repairs[i],'quantity':1},token,'reserve-'+self.uid+'-'+str(i)) for i in range(2)]
            codes=sorted(f.result()[0] for f in futures)
        if codes != [201,409]:
            raise RuntimeError('Concurrent last-part reservation must yield 201/409; got '+str(codes))
        stock=self.expect('GET',prefix+'/inventory/'+item_id,[200],token=token)
        if [stock.get(k) for k in ['quantity','reservedQuantity','availableQuantity']] != [1,1,0]:
            raise RuntimeError('Stock quantity/reservation invariant broken')
        payment={'repairOrderId':rid,'amountMinor':1000,'method':'CASH'}
        a=self.expect('POST',prefix+'/payments',[200,201],payment,token,'payment-'+self.uid)
        b=self.expect('POST',prefix+'/payments',[200,201],payment,token,'payment-'+self.uid)
        if not a.get('id') or a['id'] != b.get('id'):
            raise RuntimeError('Payment idempotency broken')
        listing=self.expect('GET',prefix+'/payments?repairOrderId='+rid,[200],token=token)
        if len(listing['items']) != 1 or listing['items'][0]['id'] != a['id']:
            raise RuntimeError('Repeated payment created multiple ledger entries')
        self.results.append({'check':'stock-concurrency-and-payment-idempotency','passed':True})
        if self.stage < 7:
            return
        link=self.expect('POST',prefix+'/repairs/'+rid+'/tracking-links',[201],{},token)
        public=self.expect('GET',prefix+'/public/tracking/'+link['token'],[200])
        allowed={'orderNumber','device','status','publicHistory','agreedAmountMinor','estimatedReadyAt','workshop','estimate'}
        if not {'orderNumber','device','status'}.issubset(public) or set(public)-allowed:
            raise RuntimeError('Public tracking response violates allowlist')
        if not isinstance(public['device'],dict) or set(public['device'])-{'type','manufacturer','model'}:
            raise RuntimeError('Public device must not expose serials, customer references or private data')
        if 'workshop' in public and (not isinstance(public['workshop'],dict) or set(public['workshop'])-{'name','phone','address'}):
            raise RuntimeError('Public workshop violates privacy allowlist')
        self.expect('DELETE',prefix+'/repairs/'+rid+'/tracking-links/'+link['token'],[204],token=token)
        self.expect('GET',prefix+'/public/tracking/'+link['token'],[404,410])
        document=self.expect('POST',prefix+'/documents',[201],{'repairOrderId':rid,'type':'INTAKE'},token)
        pdf_path=prefix+'/documents/'+document['id']+'/download'
        status,data,raw,kind=self.request('GET',pdf_path,token=token)
        if status != 200 or not raw.startswith(b'%PDF-') or 'application/pdf' not in kind or len(raw)<500:
            raise RuntimeError('Document must be actual nonempty PDF bytes')
        (self.evidence/'sample-intake.pdf').write_bytes(raw)
        self.expect('GET',pdf_path,[403,404],token=other_token)
        if self.stage >= 8:
            notes=self.expect('GET',prefix+'/notifications',[200],token=token)
            if not isinstance(notes.get('items'),list):
                raise RuntimeError('Notifications endpoint must return actual list')


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',type=Path,required=True)
    parser.add_argument('--stage',required=True)
    parser.add_argument('--evidence',type=Path,required=True)
    args=parser.parse_args()
    probe=Probe(args.root,args.stage,args.evidence)
    try:
        probe.run()
        # Route tokens are redacted before persisting evidence.
        for row in probe.results:
            if 'route' in row and '/tracking/' in row['route']:
                row['route']=row['route'].split('/tracking/')[0]+'/tracking/[redacted]'
            if 'route' in row and '/tracking-links/' in row['route']:
                row['route']=row['route'].split('/tracking-links/')[0]+'/tracking-links/[redacted]'
        atomic(args.evidence/'http-probe.json',{'passed':True,'checks':probe.results})
        print('PASS: independent HTTP/DB checks')
        return 0
    except (OSError,ValueError,KeyError,RuntimeError,urllib.error.URLError) as exc:
        print('FAIL:',type(exc).__name__,str(exc),file=sys.stderr)
        return 1
    finally:
        probe.close()


if __name__=='__main__':
    sys.exit(main())
