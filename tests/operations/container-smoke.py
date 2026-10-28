#!/usr/bin/env python3
"""Real TLS/HTTP/container checks against an existing isolated CX-02 local stack.

No builds, deployment, cloud calls, data cleanup or Git operations.
"""
import argparse
import json
import os
from pathlib import Path
import re
import ssl
import subprocess
import urllib.request
import urllib.error
import uuid


def docker(*args):
    result = subprocess.run(['docker', *args], capture_output=True, timeout=30)
    if result.returncode:
        raise RuntimeError('Local container inspection failed')
    return result.stdout.decode().strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', required=True)
    parser.add_argument('--ca', type=Path, required=True)
    parser.add_argument('--evidence', type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch(r'ustadesk-cx02-[a-z0-9-]+', args.project):
        parser.error('Only a dedicated ustadesk-cx02-* local project is allowed')
    root = Path(__file__).resolve().parents[2]
    args.evidence = args.evidence.resolve()
    if not args.evidence.is_relative_to((root / '.local').resolve()) or args.evidence.exists():
        parser.error('Evidence must be a new file inside project .local; existing reports are never replaced')
    records = []
    def save(passed):
        args.evidence.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        descriptor = os.open(args.evidence, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, 'w') as stream:
            json.dump({'passed': passed, 'checks': records, 'external_actions': False}, stream, indent=2)
            stream.write('\n')
    def check(name, condition):
        records.append({'check': name, 'passed': bool(condition)})
        if not condition:
            save(False)
            raise RuntimeError(name + ' failed')
    containers = {}
    for service in ['caddy', 'api', 'web', 'migrate', 'db']:
        name = args.project + '-' + service + '-1'
        label = docker('inspect', '--format', '{{index .Config.Labels "com.docker.compose.project"}}', name)
        check(service + '-isolated-owner', label == args.project)
        containers[service] = name
    ports = json.loads(docker('inspect', '--format', '{{json .NetworkSettings.Ports}}', containers['caddy']))
    published = ports['443/tcp']
    check('tls-loopback-only', len(published) == 1 and published[0]['HostIp'] == '127.0.0.1')
    for service in ['db', 'api', 'web']:
        bindings = json.loads(docker('inspect', '--format', '{{json .HostConfig.PortBindings}}', containers[service]))
        check(service + '-no-host-port', not bindings)
    check('migration-exit-zero', docker('inspect', '--format', '{{.State.ExitCode}}', containers['migrate']) == '0')
    for service in ['db', 'api', 'web']:
        check(service + '-healthy', docker('inspect', '--format', '{{.State.Health.Status}}', containers[service]) == 'healthy')
    runtime = json.loads(docker('exec', containers['api'], 'node', '-e',
        "const fs=require('node:fs'); console.log(JSON.stringify({uid:process.getuid(),cli:fs.existsSync('/app/node_modules/prisma/build/index.js'),privateFiles:['.env','.git','.local'].some(p=>fs.existsSync('/app/'+p))}));"))
    check('api-non-root', runtime['uid'] == 1000)
    check('api-no-cli-or-private-source', not runtime['cli'] and not runtime['privateFiles'])
    check('web-no-inherited-low-port-capability', not docker('exec', containers['web'], 'getcap', '/usr/bin/caddy'))
    origin = 'https://localhost:' + published[0]['HostPort']
    context = ssl.create_default_context(cafile=str(args.ca))
    def request(path, body=None, token=None):
        headers = {'Content-Type': 'application/json'}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(origin + path, data=data, headers=headers)
        try:
            response = urllib.request.urlopen(req, context=context, timeout=10)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            payload = response.read()
            return response.status, response.headers, payload
    status, headers, payload = request('/health')
    check('tls-health-db', status == 200 and json.loads(payload)['status'] == 'ok')
    check('gateway-security-headers', headers.get('Referrer-Policy') == 'no-referrer' and headers.get('X-Content-Type-Options') == 'nosniff' and "frame-ancestors 'none'" in headers.get('Content-Security-Policy', '') and headers.get('Server') is None)
    status, _, html = request('/tracking/' + 'a' * 64)
    check('portal-spa-over-tls', status == 200 and b'id="root"' in html)
    assets = re.findall(rb'src="(/assets/[^"]+\.js)"', html)
    check('portal-script-present', bool(assets))
    status, headers, asset = request(assets[0].decode())
    check('portal-javascript-over-tls', status == 200 and 'javascript' in headers.get('Content-Type', '') and len(asset) > 100)
    identity = {'name': 'Synthetic Container Owner', 'email': 'container-' + uuid.uuid4().hex + '@example.test',
        'password': 'placeholder-container-password', 'organizationName': 'Synthetic TLS Workshop'}
    status, _, payload = request('/api/v1/auth/register', identity)
    check('register-real-postgresql', status == 201 and json.loads(payload)['data']['membership']['role'] == 'OWNER')
    owner = json.loads(payload)['data']
    status, _, payload = request('/api/v1/auth/login', {key: identity[key] for key in ['email', 'password']})
    check('login-through-proxy', status == 200 and json.loads(payload)['data']['organization']['id'] == owner['organization']['id'])
    token = json.loads(payload)['data']['accessToken']
    status, _, payload = request('/api/v1/auth/me', token=token)
    check('authenticated-me', status == 200 and json.loads(payload)['data']['user']['id'] == owner['user']['id'])
    status, _, payload = request('/api/v1/customers', {'name': 'Synthetic Link Customer', 'phone': '+12025550199'}, token)
    check('tracking-customer-created', status == 201)
    customer = json.loads(payload)['data']
    status, _, payload = request('/api/v1/devices', {'customerId': customer['id'], 'type': 'SMARTPHONE', 'manufacturer': 'Synthetic', 'model': 'TLS Phone'}, token)
    check('tracking-device-created', status == 201)
    device = json.loads(payload)['data']
    intake = {'customerId': customer['id'], 'deviceId': device['id'], 'reportedIssue': 'Synthetic TLS tracking', 'requestId': str(uuid.uuid4())}
    status, _, payload = request('/api/v1/repairs', intake, token)
    order = json.loads(payload).get('data', {})
    tracking = order.get('tracking', {})
    check('tracking-intake-trusted-tls-origin', status == 201 and tracking.get('url') == origin + '/tracking/' + tracking.get('token', '') and bool(re.fullmatch(r'[a-f0-9]{64}', tracking.get('token', ''))))
    status, _, payload = request('/api/v1/repairs', intake, token)
    retry = json.loads(payload).get('data', {})
    check('tracking-retry-no-capability', status == 201 and retry.get('id') == order['id'] and 'tracking' not in retry)
    status, _, payload = request('/api/v1/public/tracking/' + tracking['token'] + '/portal')
    check('tracking-public-live', status == 200 and json.loads(payload)['data']['orderNumber'] == order['number'])
    status, _, payload = request('/api/v1/repairs/' + order['id'] + '/tracking-links/rotate', {}, token)
    replacement = json.loads(payload).get('data', {})
    check('tracking-rotate-tls-origin', status == 201 and replacement.get('url') == origin + '/tracking/' + replacement.get('token', '') and replacement.get('token') != tracking['token'])
    status, _, _ = request('/api/v1/public/tracking/' + tracking['token'] + '/portal')
    check('tracking-old-capability-revoked', status == 404)
    status, _, payload = request('/api/v1/public/tracking/' + replacement['token'] + '/portal')
    check('tracking-replacement-live', status == 200 and json.loads(payload)['data']['orderNumber'] == order['number'])
    status, _, _ = request('/api/v1/auth/me')
    check('unauthenticated-denied', status == 401)
    status, _, _ = request('/api/v1/auth/login', {'email': identity['email'], 'password': 'placeholder-wrong-password'})
    check('invalid-password-denied', status == 401)
    status, _, packet = request('/socket.io/?EIO=4&transport=polling')
    check('socket-polling-route-preserved', status == 200 and packet.startswith(b'0{'))
    # No skip-verification flag or global trust modification. The internal CA
    # must be explicitly supplied, and default host trust must reject it.
    try:
        urllib.request.urlopen(origin + '/health', timeout=5).close()
    except urllib.error.URLError as error:
        check('untrusted-ca-rejected', isinstance(error.reason, ssl.SSLCertVerificationError))
    else:
        check('untrusted-ca-rejected', False)
    save(True)
    print('PASS:', len(records), 'real isolated container/TLS/HTTP checks; evidence:', args.evidence)


if __name__ == '__main__':
    main()
