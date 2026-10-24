#!/usr/bin/env python3
"""UstaDesk: sequential Codex jobs, fail-closed gates and durable local evidence."""
from __future__ import annotations
import argparse
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import smtplib
import subprocess
import sys
import time
import uuid
import urllib.request

MAX_ATTEMPTS = 3
STAGE_TIMEOUT = 5400
VERIFY_TIMEOUT = 2400
PERMISSION_PROFILE = 'ustadesk-automation'
HEREDOC_PROBE = "set -eu\ncat <<'USTADESK_HEREDOC_PROBE'\nPASS: zsh heredoc inside workspace\nUSTADESK_HEREDOC_PROBE\n"
# Inherit :workspace's protected .git/.agents/.codex/.aws carveouts. Keep the
# previous repo-only writes; npm/Expo use our explicit in-repo TMPDIR instead.
PERMISSION_CONFIG = ('permissions = {"ustadesk-automation" = {"extends" = ":workspace", '
                     '"workspace_roots" = {}, "filesystem" = {":slash_tmp" = "read", ":tmpdir" = "read", '
                     '":workspace_roots" = {"." = "write", ".codex-progress/tmp" = "write"}}, '
                     '"network" = {"enabled" = true}}}')
TRANSIENT = re.compile(r'\b429\b|\b50[234]\b|temporar(?:y|ily)|connection (?:reset|refused)|timed? out|timeout|stream disconnected|network is unreachable', re.I)
PERMANENT = re.compile(r'insufficient_quota|usage limit|quota exceeded|401|403|unauthorized|authentication|permission denied|operation not permitted|sandbox_apply|approval required|not logged in', re.I)
STORAGE_BUILD_ATTEMPTS = 3
STORAGE_BUILD_TRANSIENT = re.compile(
    r'\bunexpected EOF\b|connection (?:reset|refused)|TLS handshake timeout|i/o timeout|'
    r'network is unreachable|temporary failure in name resolution|\b(?:429|502|503|504)\b', re.I)
STORAGE_BUILD_PERMANENT = re.compile(
    r'permission denied|operation not permitted|unauthorized|authentication required|pull access denied|'
    r'checksum mismatch|SECURITY ERROR|no matching manifest|exec format error|'
    r'requires go [>=]|unknown revision|syntax error|undefined:|\b(?:401|403|404)\b', re.I)
PROTECTED = ['.gitignore', 'auto-codex.sh', 'AGENTS.md', 'IMPLEMENTATION_PLAN.md', 'AUTOMATION_README.md',
             'docs/PRODUCT_SPEC.md', '.codex-progress/stages.json', '.codex-progress/report.schema.json',
             '.codex-progress/local-services.compose.yaml', '.codex-progress/gitleaks.toml', '.codex-progress/gitleaks.empty']
PROTECTED += ['.codex-progress/tasks.json', '.codex-progress/task-report.schema.json', '.codex-progress/tasks/README.md']
from skills import CONTROL_FILES
PROTECTED += CONTROL_FILES


def stamp():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=5))).isoformat(timespec='seconds')


def atomic(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.tmp-' + uuid.uuid4().hex)
    with temporary.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)


def inside(root, path):
    try:
        Path(path).resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False


def read_json(path):
    with Path(path).open(encoding='utf-8') as stream:
        return json.load(stream)


def capture(args, cwd, timeout=20, env=None):
    result = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed (exit {result.returncode}): {result.stderr.strip()[:700]}')
    return result.stdout.strip()


def stages_for(root):
    stages = read_json(root / '.codex-progress/stages.json')
    if [s['id'] for s in stages] != [f'{n:02}' for n in range(1, 10)]:
        raise RuntimeError('Expected exactly nine ordered stages 01..09')
    for stage in stages:
        for path in stage['files']:
            if not inside(root, root / path):
                raise RuntimeError('Artifact escapes repository: ' + path)
        if stage['min_acceptance_tests'] < 1 or not stage['criteria']:
            raise RuntimeError('Invalid completion criteria')
    return stages


def root_check(root):
    if root != Path(capture(['git', 'rev-parse', '--show-toplevel'], root)).resolve():
        raise RuntimeError('Script must live at the current repository root')
    for directory in ['scripts/automation', '.agents', '.agents/skills', '.codex-progress', '.codex-progress/stages', '.codex-progress/tasks', '.codex-progress/migration-backup', '.codex-progress/runs']:
        path = root / directory
        if path.is_symlink() or not inside(root, path):
            raise RuntimeError('Unsafe automation directory: ' + directory)
    for file in PROTECTED:
        if not (root / file).is_file() or (root / file).is_symlink():
            raise RuntimeError('Missing or symlinked automation file: ' + file)


def state_for(root, stage):
    path = state_path(root, stage)
    if not path.exists():
        return {'stage': stage, 'status': 'pending', 'attempts_total': 0, 'history': []}
    if path.is_symlink():
        raise RuntimeError('State must not be a symlink')
    try:
        state = read_json(path)
    except ValueError as exc:
        raise ValueError('Corrupt state ' + str(path.relative_to(root)) + ': ' + str(exc)) from exc
    if not isinstance(state, dict) or state.get('stage') != stage or state.get('status') not in {
            'pending', 'running', 'retrying', 'verified', 'sync_pending', 'completed', 'failed', 'interrupted', 'blocked'}:
        raise RuntimeError('Invalid stage state: ' + stage)
    state.setdefault('attempts_total', 0)
    state.setdefault('history', [])
    if type(state['attempts_total']) is not int or state['attempts_total'] < 0 or not isinstance(state['history'], list):
        raise RuntimeError('Invalid state history/attempts: ' + stage)
    return state


def state_path(root, identifier):
    if not re.fullmatch(r'0[1-9](?:-0[1-4])?', identifier):
        raise RuntimeError('Invalid work identifier')
    folder = 'tasks' if '-' in identifier else 'stages'
    directory = root / '.codex-progress' / folder
    if directory.is_symlink() or not inside(root, directory):
        raise RuntimeError('Unsafe state directory')
    return directory / (identifier + '.json')


def lock_info(root):
    path = root / '.codex-progress/run.lock'
    if not path.exists():
        return False, {}
    if path.is_symlink():
        raise RuntimeError('Lock must not be a symlink')
    with path.open('r+') as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            try:
                return True, json.loads(stream.read())
            except ValueError:
                return True, {}
        else:
            fcntl.flock(stream, fcntl.LOCK_UN)
            return False, {}


def status(root):
    active, info = lock_info(root)
    print('UstaDesk — ' + ('RUNNING' if active else 'not running'))
    if active:
        print('Run:', info.get('run_id', 'starting'), 'PID:', info.get('pid', '?'))
    complete = 0
    for stage in stages_for(root):
        state = state_for(root, stage['id'])
        complete += state['status'] == 'completed'
        print(f"{stage['id']}  {state['status']:12}  {stage['title']} (attempts: {state['attempts_total']})")
        if state.get('reason'):
            print('    ' + state['reason'])
        if state.get('github'):
            print('    GitHub:', state['github'].get('commit', '?'), 'confirmed:', state['github'].get('remote_confirmed', False))
        if state.get('evidence'):
            print('    evidence: ' + state['evidence'])
    print(f'Completed: {complete}/9')
    latest = root / '.codex-progress/LATEST'
    if latest.exists():
        print('Latest logs:', latest.read_text().strip())
    return 0


def request_stop(root):
    active, info = lock_info(root)
    if not active:
        print('No active run. Files and previous results are preserved.')
        return 0
    if not info.get('run_id'):
        raise RuntimeError('Runner is acquiring its lock; retry stop in a moment')
    atomic(root / '.codex-progress/STOP', {'run_id': info['run_id'], 'requested_at': stamp()})
    print('Safe stop requested. The runner will terminate its current process group, save state and exit.')
    return 0


def diagnostics(root):
    checks = []
    def check(label, fn):
        try:
            detail = fn()
            checks.append({'check': label, 'ok': True, 'detail': str(detail)})
        except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
            checks.append({'check': label, 'ok': False, 'detail': str(exc)})
    check('macOS', lambda: 'macOS' if sys.platform == 'darwin' else (_ for _ in ()).throw(RuntimeError('Real runs require macOS')))
    for tool in ['git', 'codex', 'node', 'npm', 'docker', 'caffeinate']:
        check(tool, lambda tool=tool: shutil.which(tool) or (_ for _ in ()).throw(RuntimeError(tool + ' not on PATH')))
    check('git root', lambda: capture(['git', 'rev-parse', '--show-toplevel'], root))
    check('Codex version', lambda: capture(['codex', '--version'], root))
    def cli_options():
        if '--no-daemon' not in capture(['codex', '--help'], root):
            raise RuntimeError('Update Codex CLI; missing --no-daemon')
        help_text = capture(['codex', 'exec', '--help'], root)
        for flag in ['--sandbox', '--json', '--output-schema', '--output-last-message', '--ignore-user-config', '--ephemeral']:
            if flag not in help_text:
                raise RuntimeError('Update Codex CLI; missing ' + flag)
        sandbox_help = capture(['codex', 'sandbox', '--help'], root)
        return sandbox_style_from_help(sandbox_help)
    check('Codex flags', cli_options)
    check('Codex authentication', lambda: capture(['codex', 'login', 'status'], root))
    def node_lts():
        version = capture(['node', '--version'], root)
        major = int(version.lstrip('v').split('.')[0])
        if major not in (22, 24):
            raise RuntimeError(version + ': use Node LTS 22 or 24; recommended 24')
        return version
    check('Node LTS', node_lts)
    check('npm version', lambda: capture(['npm', '--version'], root))
    check('Docker Compose v2', lambda: capture(['docker', 'compose', 'version', '--short'], root))
    check('Docker daemon', lambda: capture(['docker', 'info', '--format', '{{.ServerVersion}}'], root))
    def github_check():
        from github_sync import GitHubSync
        return GitHubSync(root, root / '.codex-progress/github/check-logs').check()
    check('GitHub authentication/remote', github_check)
    def skills_check():
        from skills import validate_skills
        validate_skills(root)
        return '8 project skills; 36 routes; at most 4 selected; no extra permissions'
    check('Project skills configuration', skills_check)
    for row in checks:
        print(('OK   ' if row['ok'] else 'FAIL ') + row['check'] + ': ' + row['detail'])
    return checks


class Stopped(Exception):
    pass


def sandbox_style_from_help(help_text):
    if '--permission-profile' in help_text:
        return 'permission-profile'
    return 'legacy-macos' if re.search(r'^\s+macos\s', help_text, re.M) else 'native'


class Pipeline:
    def __init__(self, root, stages, stage_timeout=STAGE_TIMEOUT, verify_timeout=VERIFY_TIMEOUT):
        self.root, self.stages = root, stages
        self.stage_timeout, self.verify_timeout = stage_timeout, verify_timeout
        self.run_id = dt.datetime.now().strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:8]
        self.directory = root / '.codex-progress/runs' / self.run_id
        self.stop = False
        self.lock = None
        self.current_stage = None
        self.child = None
        self.caffeine = None
        self.env = os.environ.copy()
        self.env.update(CI='1', npm_config_cache=str(root / '.codex-progress/cache/npm'),
                        TMPDIR=str(root / '.codex-progress/tmp'),
                        TMPPREFIX=str(root / '.codex-progress/tmp/zsh'),
                        XDG_CACHE_HOME=str(root / '.codex-progress/cache'),
                        BUILDX_CONFIG=str(root / '.codex-progress/cache/docker-buildx'),
                        EXPO_NO_TELEMETRY='1', NO_COLOR='1')
        # Real external deliveries are disabled. These are local development credentials.
        self.env['NOTIFICATIONS_EXTERNAL_ENABLED'] = 'false'
        self.compose_project = 'ustadesk-auto-' + hashlib.sha256(str(root).encode()).hexdigest()[:10]
        self.sandbox_style = 'native'
        self.github = None
        self.sync_active = False
        self.confirming_completed = False

    def log(self, message):
        line = f'[{stamp()}] {message}'
        print(line, flush=True)
        with (self.directory / 'runner.log').open('a') as stream:
            stream.write(line + '\n')

    def acquire(self, publish_latest=True):
        path = self.root / '.codex-progress/run.lock'
        if path.is_symlink():
            raise RuntimeError('Unsafe lock symlink')
        self.lock = path.open('a+')
        try:
            fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            self.lock.close()
            self.lock = None
            raise RuntimeError('Another UstaDesk run is active; use status or stop')
        self.lock.seek(0)
        self.lock.truncate()
        json.dump({'pid': os.getpid(), 'run_id': self.run_id, 'started_at': stamp()}, self.lock)
        self.lock.flush()
        self.directory.mkdir(parents=True)
        for folder in ['tmp', 'cache']:
            (self.root / '.codex-progress' / folder).mkdir(exist_ok=True)
        if publish_latest:
            (self.root / '.codex-progress/LATEST').write_text(str(self.directory) + '\n')

    def stop_requested(self):
        path = self.root / '.codex-progress/STOP'
        if self.stop:
            return True
        if path.exists():
            try:
                self.stop = read_json(path).get('run_id') == self.run_id
            except (ValueError, OSError):
                self.stop = True  # malformed stop requests fail safe
        return self.stop

    def terminate_group(self, process):
        # Popen uses a dedicated session: never signal the Terminal or another run.
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            process.poll()
            try:
                os.killpg(process.pid, 0)
            except ProcessLookupError:
                break
            time.sleep(0.1)
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait()

    def command(self, args, log_path, timeout, stdin=None, env=None):
        if self.stop_requested():
            raise Stopped()
        with Path(log_path).open('wb') as output:
            input_stream = Path(stdin).open('rb') if stdin else subprocess.DEVNULL
            try:
                process = subprocess.Popen(args, cwd=self.root, env=env or self.env,
                                           stdin=input_stream, stdout=output, stderr=subprocess.STDOUT,
                                           start_new_session=True, close_fds=True)
                self.child = process
                started = last_update = time.monotonic()
                while process.poll() is None:
                    if self.stop_requested():
                        self.terminate_group(process)
                        raise Stopped()
                    now = time.monotonic()
                    if now - started > timeout:
                        self.terminate_group(process)
                        output.write(b'\nRUNNER_TIMEOUT: process group terminated\n')
                        return 124
                    if now - last_update > 45:
                        self.log(f'Working; elapsed {int(now-started)}s; log: {Path(log_path).relative_to(self.root)}')
                        last_update = now
                    time.sleep(0.25)
                if self.stop_requested():
                    self.terminate_group(process)
                    raise Stopped()
                # Terminate forgotten background children in this command's session.
                self.terminate_group(process)
                return process.returncode
            finally:
                if stdin:
                    input_stream.close()
                self.child = None

    def update(self, stage, result, reason='', **extra):
        state = state_for(self.root, stage)
        entry = {'at': stamp(), 'run_id': self.run_id, 'status': result, 'reason': reason, **extra}
        state['history'].append(entry)
        state.update(entry)
        atomic(state_path(self.root, stage), state)
        with (self.root / 'PROGRESS.md').open('a') as stream:
            stream.write(f'\n- {stamp()} — этап {stage}: **{result}**. {reason} Run: `{self.run_id}`.\n')
        self.log(f'Stage {stage}: {result}. {reason}')

    def control_hashes(self):
        files = list(PROTECTED) + ['PROGRESS.md']
        if (self.root / '.codex-progress/runtime.env').exists():
            files.append('.codex-progress/runtime.env')
        files += [str(p.relative_to(self.root)) for p in (self.root / 'scripts/automation').rglob('*') if p.is_file() and '__pycache__' not in p.parts]
        files += [str(p.relative_to(self.root)) for p in (self.root / '.codex-progress/stages').glob('*.json')]
        files += [str(p.relative_to(self.root)) for p in (self.root / '.codex-progress/tasks').glob('*.json')]
        files += [str(p.relative_to(self.root)) for p in (self.root / '.codex-progress/migration-backup').rglob('*.json')]
        files += [str(p.relative_to(self.root)) for p in (self.root / '.codex-progress/github').glob('*.json')]
        migration = self.root / '.codex-progress/github/history-migrations'
        if migration.is_symlink():
            raise RuntimeError('Unsafe authorship migration path')
        files += [str(p.relative_to(self.root)) for p in migration.rglob('*') if p.is_file() or p.is_symlink()]
        files += [str(p.relative_to(self.root)) for p in (self.root / '.agents/skills').rglob('*') if p.is_file()]
        hashes = {}
        for f in sorted(files):
            path = self.root / f
            if path.is_symlink() or not inside(self.root, path):
                raise RuntimeError('Unsafe protected automation/skill path: ' + f)
            hashes[f] = hashlib.sha256(path.read_bytes()).hexdigest()
        return hashes

    def guard(self, expected):
        if self.control_hashes() != expected:
            raise RuntimeError('Protected automation/criteria/state changed. Stopping before any generated code is executed. Review git diff.')
        root_check(self.root)

    def make_github(self):
        from github_sync import GitHubSync
        return GitHubSync(self.root, self.directory / 'github', stop=self.stop_requested)

    def publish_stage(self, stage, state):
        if not state.get('verified_snapshot'):
            raise RuntimeError('Verified stage lacks its source snapshot; reverify before publishing')
        self.sync_active = True
        receipt = self.github.synchronize(stage, state['evidence'], state['verified_snapshot'])
        self.update(stage['id'], 'completed', 'Local gates passed; exact stage commit confirmed on GitHub.',
                    evidence=state['evidence'], github=receipt)
        self.sync_active = False

    def resume_publications(self):
        # Run BEFORE Node/Docker/Codex preflight; an existing commit needs no redevelopment.
        for stage in self.stages:
            state = state_for(self.root, stage['id'])
            if state['status'] in ('verified', 'sync_pending'):
                self.current_stage = stage['id']
                if ('-' in stage['id'] and self.github.snapshot() != state.get('verified_snapshot', '')
                        and self.github.journal(stage['id']) is None):
                    raise RuntimeError('Pending task source changed before publication; preserve sync_pending. '
                        'Recheck gates without development/push: python3 -B scripts/automation/reverify_pending.py --task ' + stage['id'])
                if self.github.reverify_if_uncommitted(stage['id'], state.get('verified_snapshot','')):
                    self.update(stage['id'], 'interrupted', 'Source changed before a local commit; preserve work and reverify the current stage.')
                    continue
                if not self.validate_completion(stage, state):
                    raise RuntimeError('Saved verification evidence failed before retrying push')
                self.log('Resuming existing publication transaction for stage ' + stage['id'])
                self.publish_stage(stage, state)
        self.current_stage = None

    def compose(self):
        return ['docker', 'compose', '--project-name', self.compose_project,
                '--file', str(self.root / '.codex-progress/local-services.compose.yaml')]

    def prepare_services(self):
        path = self.root / '.codex-progress/runtime.env'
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
        self.check_service_connections()
        # A useful local environment for manual development. Never print these values.
        with path.open('w') as stream:
            for key in [*values, 'DATABASE_URL', 'TEST_DATABASE_URL', 'S3_ENDPOINT', 'S3_ACCESS_KEY_ID',
                        'S3_SECRET_ACCESS_KEY', 'S3_BUCKET', 'S3_REGION', 'SMTP_HOST', 'SMTP_PORT',
                        'SMTP_SECURE', 'MAILPIT_URL', 'CUSTOMER_WEB_URL', 'NOTIFICATIONS_EXTERNAL_ENABLED']:
                stream.write(key + '=' + self.env[key] + '\n')
        os.chmod(path, 0o600)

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

    def sandbox_config(self):
        if self.sandbox_style == 'permission-profile':
            return ['-c', 'default_permissions="'+PERMISSION_PROFILE+'"', '-c', PERMISSION_CONFIG]
        return ['-c', 'sandbox_mode="workspace-write"', '-c', 'sandbox_workspace_write.writable_roots=[]',
                '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
                '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true',
                '-c', 'sandbox_workspace_write.network_access=true']

    def exec_args(self, attempt):
        legacy = [] if self.sandbox_style == 'permission-profile' else ['--sandbox', 'workspace-write']
        return ['codex', '--no-daemon', '-a', 'never', 'exec', '--ignore-user-config', '--ephemeral', *legacy,
                '--cd', str(self.root), *self.sandbox_config(),
                '-c', 'shell_environment_policy.experimental_use_profile=false',
                '-c', 'shell_environment_policy.inherit="all"',
                '-c', 'shell_environment_policy.include_only=' + json.dumps([
                    'PATH','HOME','USER','LOGNAME','SHELL','LANG','TERM','TMPDIR','TMPPREFIX','CI','npm_config_cache',
                    'XDG_CACHE_HOME','EXPO_NO_TELEMETRY','NO_COLOR','DATABASE_URL','TEST_DATABASE_URL',
                    'JWT_ACCESS_SECRET','JWT_REFRESH_SECRET','S3_ENDPOINT','S3_ACCESS_KEY_ID',
                    'S3_SECRET_ACCESS_KEY','S3_BUCKET','S3_REGION','SMTP_HOST','SMTP_PORT','SMTP_SECURE',
                    'MAILPIT_URL','CUSTOMER_WEB_URL','HOST','NODE_ENV','NOTIFICATIONS_EXTERNAL_ENABLED']),
                '--json', '--color', 'never', '--output-schema', str(self.root / '.codex-progress/report.schema.json'),
                '--output-last-message', str(attempt / 'report.json'), '-']

    def sandbox_command(self, args):
        command = ['codex', 'sandbox']
        if self.sandbox_style == 'permission-profile':
            command += ['--permission-profile', PERMISSION_PROFILE, '--include-managed-config']
        elif self.sandbox_style == 'legacy-macos':
            command.append('macos')
        return [*command, '--cd', str(self.root), *self.sandbox_config(), '--', *args]

    def sandbox_preflight(self):
        code = self.command(self.sandbox_command(['/usr/bin/true']), self.directory / 'sandbox-preflight.log', 30)
        if code:
            return code
        return self.command(self.sandbox_command(['/bin/zsh', '-lc', HEREDOC_PROBE]),
                            self.directory / 'sandbox-shell.log', 30)

    def verification_args(self, stage, evidence):
        return self.sandbox_command(['python3', str(self.root / 'scripts/automation/verify.py'),
                                    '--root', str(self.root), '--stage', stage, '--evidence', str(evidence)])

    def verify(self, stage, directory):
        evidence = directory / 'verification'
        evidence.mkdir()
        safe_keys = {'PATH','HOME','USER','LOGNAME','SHELL','LANG','TERM','TMPDIR','TMPPREFIX','CI','npm_config_cache',
                     'XDG_CACHE_HOME','EXPO_NO_TELEMETRY','NO_COLOR','DATABASE_URL','TEST_DATABASE_URL',
                     'JWT_ACCESS_SECRET','JWT_REFRESH_SECRET','S3_ENDPOINT','S3_ACCESS_KEY_ID',
                     'S3_SECRET_ACCESS_KEY','S3_BUCKET','S3_REGION','SMTP_HOST','SMTP_PORT','SMTP_SECURE',
                     'MAILPIT_URL','CUSTOMER_WEB_URL','HOST','NODE_ENV','NOTIFICATIONS_EXTERNAL_ENABLED'}
        verification_env = {key:value for key,value in self.env.items() if key in safe_keys}
        rc = self.command(self.verification_args(stage, evidence), directory / 'verification.log', self.verify_timeout, env=verification_env)
        if rc:
            return False
        result = read_json(evidence / 'result.json')
        return result.get('stage') == stage and result.get('passed') is True

    def validate_completion(self, stage, state):
        # Validate historical evidence without executing partially written next-stage
        # suites. The next unfinished stage runs the full cumulative regression gate.
        from verify import assert_test_report
        evidence = self.root / state.get('evidence', '')
        if not inside(self.root / '.codex-progress/runs', evidence):
            raise RuntimeError('Unsafe/missing completion evidence for ' + stage['id'])
        report = self.validate_report(evidence / 'report.json', stage['id'])
        if report['status'] != 'completed' or read_json(evidence / 'exit.json').get('codex_exit') != 0:
            raise RuntimeError('Completed stage has no successful Codex invocation')
        result = read_json(evidence / 'verification/result.json')
        if result.get('stage') != stage['id'] or result.get('passed') is not True:
            raise RuntimeError('Completed stage has no successful verification')
        for relative in stage['files']:
            path = self.root / relative
            if not inside(self.root, path) or not path.is_file() or not path.stat().st_size:
                raise RuntimeError('Completed artifact missing: ' + relative)
        assert_test_report(evidence / 'verification/unit.json', 1)
        assert_test_report(evidence / 'verification/integration.json', 1)
        assert_test_report(evidence / 'verification/acceptance.json', sum(s['min_acceptance_tests'] for s in self.stages[:int(stage['id'])]))
        return True

    def prompt(self, stage, attempt_number, previous):
        return f'''Ты реализуешь UstaDesk в текущем репозитории: {self.root}.
Только этап {stage['id']} — {stage['title']}. Это отдельный последовательный вызов, попытка {attempt_number}.
Прочитай AGENTS.md, docs/PRODUCT_SPEC.md, IMPLEMENTATION_PLAN.md, PROGRESS.md,
существующий код и docs/stages предыдущих этапов. Не пересоздавай существующие файлы без необходимости.
Если есть незавершённая работа, продолжи её. Предыдущая диагностика: {previous or 'нет'}.
Исправляй причины ошибок, не ослабляй проверки. Не редактируй защищённые automation файлы или state.
Критерии текущего этапа:
{chr(10).join('- '+c for c in stage['criteria'])}
Артефакты: {json.dumps(stage['files'], ensure_ascii=False)}.
Acceptance suite tests/acceptance/stage-{stage['id']}.test.js: минимум {stage['min_acceptance_tests']} содержательных тестов.
Сохраняй совместимость с независимыми HTTP контрактами из IMPLEMENTATION_PLAN.md.
Локальные DATABASE_URL, TEST_DATABASE_URL, S3_*, SMTP_*, JWT_* предоставлены в окружении процесса.
Значения можно прочитать из .codex-progress/runtime.env, но не печатай и не копируй их в отчёт/исходники.
npm cache и TMPDIR уже направлены в репозиторий. Нужна генерация Prisma и additive migrations;
разрешено prisma migrate deploy только на предоставленные localhost dev/test DB. Нельзя reset/drop/truncate.
Не используй DATABASE_URL/TEST_DATABASE_URL как shadow DB: Prisma пересоздаёт схему даже для migrate diff.
Disposable shadow DB не предоставлена; --shadow-database-url и migrate dev запрещены.
Генерируй SQL diff между предыдущей и текущей schema.prisma (--from-schema-datamodel/--to-schema-datamodel), без URL.
При P3005/утрате migration history остановись, не делай baseline из агента.
Все настоящие external deliveries отключены. Не выполняй git add/commit/push: это делает только runner
после независимых gates в codex/ustadesk-development. Никаких других публикаций/deploy, production и удаления данных.
Не используй внешние MCP/приложения, не отправляй сообщения. Не запускай вложенный Codex.
Обнови docs/stages/{stage['id']}.md и docs/openapi.json. PROGRESS.md/state обновляет runner.
Сначала реализуй, затем проверяй и исправляй. Остановка/недоступные инструменты -> blocked/incomplete,
сохрани все изменения. Не переходи к следующему этапу самостоятельно.
Верни строго JSON по переданной схеме; stage="{stage['id']}". completed только если всё готово;
перечисли фактические проверки и честные limitations (device/emulator/production не проверены).
'''

    def validate_report(self, path, stage):
        report = read_json(path)
        schema = read_json(self.root / '.codex-progress/report.schema.json')
        if set(report) != set(schema['required']) or report.get('stage') != stage:
            raise ValueError('Missing/unexpected report fields or wrong stage')
        if report['status'] not in ['completed', 'blocked', 'incomplete']:
            raise ValueError('Invalid report status')
        if not isinstance(report['summary'], str) or not report['summary'].strip():
            raise ValueError('Empty summary')
        for key in ['changed_files', 'checks', 'limitations', 'next_steps']:
            if not isinstance(report[key], list) or any(not isinstance(s, str) for s in report[key]):
                raise ValueError('Invalid report field: ' + key)
        for file in report['changed_files']:
            if not inside(self.root, self.root / file):
                raise ValueError('Changed file outside repo')
        return report

    def finish_run(self, overall):
        atomic(self.directory / 'run-result.json', {'run_id': self.run_id, 'status': overall, 'ended_at': stamp()})

    def execute(self):
        self.acquire()
        old_handlers = {}
        def on_signal(signum, frame):
            self.stop = True
        for sig in [signal.SIGINT, signal.SIGTERM]:
            old_handlers[sig] = signal.signal(sig, on_signal)
        overall = 'failed'
        try:
            self.log('GitHub preflight and pending publication recovery; no Codex development call yet')
            self.github = self.make_github()
            self.github.check(prepare=True)
            self.resume_publications()
            self.log('Preflight; no Codex development call yet')
            checks = diagnostics(self.root)
            atomic(self.directory / 'preflight.json', checks)
            if not all(c['ok'] for c in checks):
                self.log('Preflight failed; fix FAIL entries and run again. Development not started.')
                return 2
            self.sandbox_style = next(c['detail'] for c in checks if c['check'] == 'Codex flags')
            # Ensure the independent verifier can actually use the sandbox, never fall back to host execution.
            rc = self.sandbox_preflight()
            if rc:
                raise RuntimeError('Sandbox preflight failed; see sandbox-preflight.log and sandbox-shell.log. No unsafe fallback.')
            self.caffeine = subprocess.Popen(['caffeinate', '-i', '-w', str(os.getpid())], start_new_session=True)
            self.prepare_services()
            all_complete = all(state_for(self.root, s['id'])['status'] == 'completed' for s in self.stages)
            for stage in self.stages:
                if self.stop_requested():
                    raise Stopped()
                sid = stage['id']
                self.current_stage = sid
                state = state_for(self.root, sid)
                previous = state.get('evidence', '')
                if state['status'] == 'completed':
                    self.log('Checking saved evidence/artifacts for completed stage ' + sid)
                    expected = self.control_hashes()
                    if not self.validate_completion(stage, state):
                        raise RuntimeError('Saved completion evidence failed for stage ' + sid)
                    self.guard(expected)
                    self.confirming_completed = True
                    self.github.confirm_completed(stage, state.get('github', {}))
                    self.confirming_completed = False
                    self.log('Saved evidence and GitHub commit valid; skipping Codex for stage ' + sid)
                    continue
                repair_used = False
                for attempt_number in range(1, MAX_ATTEMPTS + 1):
                    attempt = self.directory / f'stage-{sid}-attempt-{attempt_number}'
                    attempt.mkdir()
                    state = state_for(self.root, sid)
                    state['attempts_total'] += 1
                    atomic(state_path(self.root, sid), state)
                    self.update(sid, 'running', f'Attempt {attempt_number}/{MAX_ATTEMPTS}', evidence=str(attempt.relative_to(self.root)))
                    prompt_path = attempt / 'prompt.md'
                    prompt_path.write_text(self.prompt(stage, attempt_number, previous))
                    (attempt / 'git-before.txt').write_text(capture(['git', 'status', '--short'], self.root))
                    expected = self.control_hashes()
                    log_file = attempt / 'codex.log'
                    rc = self.command(self.exec_args(attempt), log_file, self.stage_timeout, stdin=prompt_path)
                    self.guard(expected)
                    atomic(attempt / 'exit.json', {'codex_exit': rc, 'at': stamp()})
                    (attempt / 'git-after.txt').write_text(capture(['git', 'status', '--short'], self.root))
                    failure_type, reason = '', ''
                    report = None
                    if rc:
                        tail = log_file.read_text(errors='replace')[-24000:]
                        failure_type = 'transient' if (rc == 124 or TRANSIENT.search(tail)) and not PERMANENT.search(tail) else 'permanent'
                        reason = f'Codex exit {rc}; {failure_type} error. See codex.log.'
                    else:
                        try:
                            report = self.validate_report(attempt / 'report.json', sid)
                        except (ValueError, OSError, TypeError) as exc:
                            failure_type, reason = 'repair', 'Invalid structured report: ' + str(exc)
                        if report and report['status'] == 'blocked':
                            failure_type, reason = 'permanent', 'Codex reports blocked; see report.json for required action.'
                        elif report and report['status'] == 'incomplete':
                            failure_type, reason = 'repair', 'Codex reports incomplete; preserve work and repair current stage.'
                        elif report:
                            self.log('Codex returned completed; starting independent verification for ' + sid)
                            publication_snapshot = self.github.snapshot()
                            verified = self.verify(sid, attempt)
                            self.guard(expected)
                            if verified:
                                if self.github.snapshot() != publication_snapshot:
                                    raise RuntimeError('Source changed while mandatory checks ran; no publication')
                                self.update(sid, 'verified', 'Independent checks and mandatory tests passed; GitHub publication pending.',
                                            evidence=str(attempt.relative_to(self.root)), verified_snapshot=publication_snapshot)
                                self.publish_stage(stage, state_for(self.root, sid))
                                break
                            failure_type, reason = 'repair', 'Mandatory independent verification failed; see verification.log.'
                    previous = str(attempt.relative_to(self.root))
                    can_retry = attempt_number < MAX_ATTEMPTS and failure_type != 'permanent' and not (failure_type == 'repair' and repair_used)
                    if failure_type == 'repair':
                        repair_used = True
                    if not can_retry:
                        self.update(sid, 'blocked' if failure_type == 'permanent' else 'failed', reason, evidence=previous)
                        return 1
                    self.update(sid, 'retrying', reason + ' Continuing existing changes.', evidence=previous)
                    delay = 15 * attempt_number if failure_type == 'transient' else 1
                    deadline = time.monotonic() + delay
                    while time.monotonic() < deadline:
                        if self.stop_requested():
                            raise Stopped()
                        time.sleep(0.25)
                else:
                    raise RuntimeError('Attempt limit reached')
            if all_complete:
                self.current_stage = self.stages[-1]['id']
                recheck = self.directory / 'final-regression-recheck'
                recheck.mkdir()
                expected = self.control_hashes()
                verified = self.verify(self.current_stage, recheck)
                self.guard(expected)
                if not verified:
                    self.update(self.current_stage, 'blocked', 'Final cumulative regression failed; preserve all previous work.', evidence=str(recheck.relative_to(self.root)))
                    return 1
            overall = 'completed'
            self.log('All work units passed local gates and remote confirmation. Review report limitations before a pilot.')
            return 0
        except Stopped:
            overall = 'interrupted'
            if self.current_stage:
                # Never revoke an already completed phase on a signal between stages.
                if state_for(self.root, self.current_stage)['status'] in ('verified','sync_pending'):
                    self.update(self.current_stage, 'sync_pending', 'Safe stop; verified work/publication transaction preserved.')
                elif state_for(self.root, self.current_stage)['status'] != 'completed':
                    self.update(self.current_stage, 'interrupted', 'Safe stop; working files and evidence preserved.')
            self.log('Stopped safely. Re-run the same command to continue.')
            return 130
        except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as exc:
            self.log('Stopped: ' + str(exc))
            if self.current_stage:
                state = state_for(self.root, self.current_stage)
                if self.confirming_completed and state['status'] == 'completed':
                    self.log('Completed local stage retained; remote confirmation must be retried before progression.')
                elif self.sync_active or state['status'] in ('verified','sync_pending'):
                    self.update(self.current_stage, 'sync_pending', str(exc))
                else:
                    self.update(self.current_stage, 'blocked', str(exc))
            if self.stop_requested():
                overall = 'interrupted'
                return 130
            return 1
        finally:
            if self.child:
                self.terminate_group(self.child)
            if self.caffeine:
                self.caffeine.terminate()
                self.caffeine.wait()
            try:
                self.finish_run(overall)
            finally:
                for sig, handler in old_handlers.items():
                    signal.signal(sig, handler)
                if self.lock:
                    fcntl.flock(self.lock, fcntl.LOCK_UN)
                    self.lock.close()
                    self.lock = None


def main(argv=None):
    parser = argparse.ArgumentParser(description='UstaDesk local sequential development automation')
    parser.add_argument('--root', required=True, type=Path)
    parser.add_argument('command', nargs='?', default='run', choices=['run', 'status', 'stop', 'doctor', 'dry-run', 'services-check', 'services-stop', 'github-check', 'skills'])
    parser.add_argument('--task', help='inspect skill selection for NN-MM; only with skills command')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--status', action='store_true')
    parser.add_argument('--stop', action='store_true')
    parser.add_argument('--stage-timeout', type=int, default=STAGE_TIMEOUT, help='seconds per Codex call (60..21600)')
    parser.add_argument('--verify-timeout', type=int, default=VERIFY_TIMEOUT, help='seconds per verification (60..7200)')
    args = parser.parse_args(argv)
    if sys.version_info < (3, 10):
        print('Python 3.10+ is required', file=sys.stderr)
        return 2
    root = args.root.resolve()
    command = 'dry-run' if args.dry_run else 'status' if args.status else 'stop' if args.stop else args.command
    try:
        root_check(root)
        stages = stages_for(root)
        from skills import validate_skills, show, selection
        validate_skills(root)
        if args.task and command!='skills':
            raise RuntimeError('--task is only an inspection option for skills, not a partial run')
        if command=='skills':
            return show(root,args.task)
        from tasks import tasks_for, TaskPipeline, task_status
        tasks = tasks_for(root)
        if command == 'status':
            return task_status(root)
        if command == 'stop':
            return request_stop(root)
        if command == 'github-check':
            from github_sync import GitHubSync
            result = GitHubSync(root, root / '.codex-progress/github/check-logs').check()
            print(json.dumps(result, ensure_ascii=False))
            return 0
        if command == 'doctor':
            return 0 if all(c['ok'] for c in diagnostics(root)) else 2
        if command == 'dry-run':
            print('DRY RUN: no codex exec, no commit/push, no containers, no installs, no application changes, no stage-state writes.')
            print('Repository:', root)
            print('9 stages / 36 tasks; legacy stage states retained and validated on run.')
            for task in tasks:
                state = state_for(root, task['id'])
                legacy = state_for(root, task['parent_stage'])
                action = 'check evidence/remote then skip' if state['status']=='completed' else 'validate legacy stage before import' if legacy['status']=='completed' and not legacy.get('granular') else 'separate codex exec + gates + commit/push/remote confirmation'
                print(task['id'], task['title'], '->', action, 'deps:', ','.join(task['depends_on']) or 'none')
                print('  checks:', ', '.join(task['checks']), '; task assertions >=', task['min_acceptance_tests'])
                print('  commit:', task['commit'])
                print('  skills:', ', '.join(s['name'] for s in selection(root,task['id'])))
            print('Sandbox: workspace-write; approvals=never (no escalation); current repo only.')
            print('Retries: at most 3 calls/task; at most one repair retry; failed tests stop progression.')
            print('GitHub: sarsennurasyll/ustadesk, only codex/ustadesk-development; pending commits push before any development.')
            print('Run doctor to check Docker, Node LTS and CLI authentication without starting development.')
            return 0
        if not 60 <= args.stage_timeout <= 21600 or not 60 <= args.verify_timeout <= 7200:
            raise RuntimeError('Timeout outside allowed bounds')
        pipeline_class = Pipeline if command == 'services-check' else TaskPipeline
        pipeline = pipeline_class(root, tasks, args.stage_timeout, args.verify_timeout)
        if command == 'services-check':
            from check_services import check_services
            return check_services(pipeline)
        if command == 'services-stop':
            pipeline.acquire()
            try:
                # Fixed trusted compose; stop only, never down -v or delete volumes.
                credential_path = root / '.codex-progress/runtime.env'
                if not credential_path.is_file():
                    print('No local services have been configured.')
                    return 0
                pipeline.env.update(dict(line.split('=',1) for line in credential_path.read_text().splitlines() if line))
                return pipeline.command(pipeline.compose()+['stop'], pipeline.directory/'services-stop.log', 120)
            finally:
                pipeline.lock.close()
        return pipeline.execute()
    except (OSError, RuntimeError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        print('ERROR:', exc, file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
