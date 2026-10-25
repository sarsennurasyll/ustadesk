"""Explicit local Docker start/check helpers; no model or task execution."""
from __future__ import annotations
import hashlib
import os
from pathlib import Path
import re
import secrets
import smtplib
import subprocess
import sys
import time
import urllib.request
import uuid
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'quality'))
from common import atomic, capture, stamp

class Stopped(RuntimeError):
    pass

STORAGE_BUILD_ATTEMPTS = 3
STORAGE_BUILD_TRANSIENT = re.compile(
    r'\bunexpected EOF\b|connection (?:reset|refused)|TLS handshake timeout|i/o timeout|'
    r'network is unreachable|temporary failure in name resolution|\b(?:429|502|503|504)\b', re.I)
STORAGE_BUILD_PERMANENT = re.compile(
    r'permission denied|operation not permitted|unauthorized|authentication required|pull access denied|'
    r'checksum mismatch|SECURITY ERROR|no matching manifest|exec format error|'
    r'requires go [>=]|unknown revision|syntax error|undefined:|\b(?:401|403|404)\b', re.I)

class LocalServices:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.directory = self.root / '.local/services' / (time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:8])
        self.directory.mkdir(parents=True, mode=0o700)
        self.stop = False
        self.env = os.environ.copy()
        self.env.update(NOTIFICATIONS_EXTERNAL_ENABLED='false', BUILDX_CONFIG=str(self.root / '.local/cache/docker-buildx'))
        # Keep the existing checkout's project identity. Do not rename its volumes.
        self.compose_project = 'ustadesk-auto-' + hashlib.sha256(str(self.root).encode()).hexdigest()[:10]

    def stop_requested(self):
        return self.stop

    def command(self, args, log_path, timeout):
        if self.stop_requested():
            raise Stopped('Interrupted; local data preserved')
        with Path(log_path).open('wb') as output:
            try:
                return subprocess.run(args, cwd=self.root, env=self.env, stdin=subprocess.DEVNULL,
                    stdout=output, stderr=subprocess.STDOUT, timeout=timeout).returncode
            except subprocess.TimeoutExpired:
                return 124

    def log(self, message):
        line = f'[{stamp()}] {message}'
        print(line, flush=True)
        with (self.directory / 'services-check.log').open('a') as stream:
            stream.write(line + '\n')

    def compose(self):
        return ['docker', 'compose', '--project-name', self.compose_project,
                '--file', str(self.root / 'infrastructure/compose.yaml')]

    def prepare_services(self):
        path = self.root / '.local/runtime.env'
        if path.is_symlink():
            raise RuntimeError('runtime.env must not be a symlink')
        if not path.exists():
            values = {'USTADESK_DB_PASSWORD': secrets.token_hex(24), 'USTADESK_STORAGE_PASSWORD': secrets.token_hex(24),
                      'JWT_ACCESS_SECRET': secrets.token_hex(48), 'JWT_REFRESH_SECRET': secrets.token_hex(48)}
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, 'w') as stream:
                for key, value in values.items():
                    stream.write(key + '=' + value + '\n')
        os.chmod(path, 0o600)
        saved = dict(line.split('=', 1) for line in path.read_text().splitlines() if line.strip())
        values = {key: saved.get(key, '') for key in ['USTADESK_DB_PASSWORD', 'USTADESK_STORAGE_PASSWORD', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']}
        for key in ['USTADESK_DB_PASSWORD', 'USTADESK_STORAGE_PASSWORD', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']:
            if not re.fullmatch(r'[0-9a-f]{48,96}', values.get(key, '')):
                raise RuntimeError('Invalid local runtime credential file')
        self.env.update(values)
        self.log('Starting only dedicated local containers; preserving named volumes')
        # Build before up: no dependency on removed minio/minio registries. The
        # initial compile may take longer than container startup; retries use cache.
        self.build_storage_image()
        rc = self.command(self.compose() + ['up', '-d', '--wait', '--wait-timeout', '120'], self.directory / 'services.log', 600)
        if rc:
            raise RuntimeError('Local services did not start; see services.log (no data removed)')
        self.discover_endpoints(values)
        self.check_service_connections()
        # A useful local environment for manual development. Never print these values.
        self.save_environment(path, values)

    def save_environment(self, path, values):
        temporary = path.with_name(path.name + '.tmp-' + uuid.uuid4().hex)
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as stream:
            for key in [*values, 'DATABASE_URL', 'TEST_DATABASE_URL', 'S3_ENDPOINT', 'S3_ACCESS_KEY_ID',
                        'S3_SECRET_ACCESS_KEY', 'S3_BUCKET', 'S3_REGION', 'SMTP_HOST', 'SMTP_PORT',
                        'SMTP_SECURE', 'MAILPIT_URL', 'CUSTOMER_WEB_URL', 'NOTIFICATIONS_EXTERNAL_ENABLED']:
                stream.write(key + '=' + self.env[key] + '\n')
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(path)

    def check_existing(self):
        path = self.root / '.local/runtime.env'
        if path.is_symlink() or not path.is_file() or path.stat().st_mode & 0o077:
            raise RuntimeError('Private .local/runtime.env required; first use local.py start')
        saved = dict(line.split('=', 1) for line in path.read_text().splitlines() if line.strip())
        values = {key:saved.get(key, '') for key in ['USTADESK_DB_PASSWORD', 'USTADESK_STORAGE_PASSWORD', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']}
        if any(not re.fullmatch(r'[0-9a-f]{48,96}', value) for value in values.values()):
            raise RuntimeError('Invalid local runtime credential file')
        self.env.update(values)
        self.discover_endpoints(values)
        self.check_service_connections()
        self.save_environment(path, values)

    def wait_storage_retry(self, seconds):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            if self.stop_requested():
                raise Stopped()
            time.sleep(0.25)

    def build_storage_image(self):
        attempts = []
        for attempt in range(1, STORAGE_BUILD_ATTEMPTS + 1):
            name = 'services-build.log' if attempt == 1 else f'services-build-attempt-{attempt:02}.log'
            log = self.directory / name
            self.log(f'Local storage build attempt {attempt}/{STORAGE_BUILD_ATTEMPTS}; log: {name}')
            rc = self.command(self.compose() + ['build', 'storage'], log, 1800)
            tail = log.read_text(errors='replace')[-64000:]
            transient = bool(STORAGE_BUILD_TRANSIENT.search(tail)) and not STORAGE_BUILD_PERMANENT.search(tail)
            retry = bool(rc and rc != 124 and transient and attempt < STORAGE_BUILD_ATTEMPTS)
            attempts.append({'attempt': attempt, 'exit_code': rc, 'log': name, 'retry': retry, 'at': stamp()})
            atomic(self.directory / 'services-build-attempts.json', {'passed': rc == 0, 'attempts': attempts})
            if rc == 0:
                return
            if not retry:
                raise RuntimeError(f'Local storage image build failed (exit {rc}, attempt {attempt}); see {name} (no data removed)')
            delay = 5 if attempt == 1 else 15
            self.log(f'Temporary storage build network failure; retry in {delay}s; preserving BuildKit cache')
            self.wait_storage_retry(delay)

    def check_service_connections(self):
        # Read-only SQL over TCP, not just pg_isready (which does not prove auth).
        for service, database in [('db', 'ustadesk_dev'), ('test-db', 'ustadesk_test')]:
            database_env = dict(self.env, PGPASSWORD=self.env['USTADESK_DB_PASSWORD'])
            actual = capture(self.compose() + ['exec', '-T', '-e', 'PGPASSWORD', service, 'psql', '-h', '127.0.0.1',
                '-U', 'ustadesk', '-d', database, '-X', '-v', 'ON_ERROR_STOP=1', '-tAc', 'SELECT current_database()'],
                self.root, env=database_env)
            if actual != database:
                raise RuntimeError('Local PostgreSQL connection failed: ' + service)
            self.log('PASS: authenticated PostgreSQL connection: ' + service)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for name, url in [('MinIO', self.env['S3_ENDPOINT'] + '/minio/health/ready'),
                          ('Mailpit', self.env['MAILPIT_URL'] + '/readyz')]:
            try:
                with opener.open(url, timeout=10) as response:
                    if response.status != 200:
                        raise RuntimeError('unexpected health status')
            except (OSError, RuntimeError) as exc:
                raise RuntimeError('Local healthcheck failed: ' + name) from exc
            self.log('PASS: HTTP readiness: ' + name)
        try:
            with smtplib.SMTP('127.0.0.1', int(self.env['SMTP_PORT']), timeout=10) as smtp:
                if smtp.noop()[0] != 250:
                    raise RuntimeError('unexpected SMTP response')
        except (OSError, smtplib.SMTPException, RuntimeError) as exc:
            raise RuntimeError('Local Mailpit SMTP check failed') from exc
        self.log('PASS: Mailpit SMTP connection (no message sent)')

    def discover_endpoints(self, values):
        def port(service, internal):
            mapping = capture(self.compose() + ['port', service, str(internal)], self.root, env=self.env)
            if not re.fullmatch(r'127\.0\.0\.1:\d+', mapping):
                raise RuntimeError('Service must bind loopback only: ' + service)
            return mapping.split(':')[-1]
        password = values['USTADESK_DB_PASSWORD']
        self.env.update(
            DATABASE_URL=f'postgresql://ustadesk:{password}@127.0.0.1:{port("db",5432)}/ustadesk_dev?schema=public',
            TEST_DATABASE_URL=f'postgresql://ustadesk:{password}@127.0.0.1:{port("test-db",5432)}/ustadesk_test?schema=public',
            S3_ENDPOINT='http://127.0.0.1:' + port('storage', 9000), S3_ACCESS_KEY_ID='ustadesk-local',
            S3_SECRET_ACCESS_KEY=values['USTADESK_STORAGE_PASSWORD'], S3_BUCKET='ustadesk-local', S3_REGION='us-east-1',
            SMTP_HOST='127.0.0.1', SMTP_PORT=port('mail', 1025), SMTP_SECURE='false',
            MAILPIT_URL='http://127.0.0.1:' + port('mail', 8025),
            CUSTOMER_WEB_URL='http://127.0.0.1:5173', HOST='127.0.0.1', NODE_ENV='development')
