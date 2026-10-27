#!/usr/bin/env python3
"""Deterministic local quality checks. Never runs Codex, commits or publishes."""
from __future__ import annotations
import argparse
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.parse import urlparse
import uuid
from common import atomic, require
from artifacts import assert_project
from migrations import assert_safe_migrations
from reports import assert_test_report, assert_baseline_suites
from skills import validate_skills

ROOT = Path(__file__).resolve().parents[2]


class Checks:
    def __init__(self, root=ROOT):
        self.root = root
        self.evidence = root / '.local/quality' / (time.strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:8])
        self.evidence.mkdir(parents=True, mode=0o700)
        self.results = []
        self.env = os.environ.copy()
        for directory in ['tmp', 'cache/npm']:
            (root / '.local' / directory).mkdir(parents=True, exist_ok=True)
        self.env.update(CI='1', NODE_ENV='test', NOTIFICATIONS_EXTERNAL_ENABLED='false', EXPO_NO_TELEMETRY='1', CHECKPOINT_DISABLE='1', PRISMA_HIDE_UPDATE_MESSAGE='1',
            __UNSAFE_EXPO_HOME_DIRECTORY=str(root / '.local/cache/expo'),
            TMPDIR=str(root / '.local/tmp'), TMPPREFIX=str(root / '.local/tmp/zsh'),
            npm_config_cache=str(root / '.local/cache/npm'), XDG_CACHE_HOME=str(root / '.local/cache'))

    def command(self, name, args, env=None, timeout=1500):
        print('CHECK:', name, flush=True)
        started = time.monotonic()
        try:
            with (self.evidence / (name + '.log')).open('wb') as stream:
                result = subprocess.run(args, cwd=self.root, env=env or self.env, stdin=subprocess.DEVNULL,
                    stdout=stream, stderr=subprocess.STDOUT, timeout=timeout)
            code = result.returncode
        except subprocess.TimeoutExpired:
            code = 124
        self.results.append({'check': name, 'exit_code': code, 'seconds': round(time.monotonic() - started, 2)})
        require(code == 0, name + ' failed; see ' + str(self.evidence / (name + '.log')))

    def run(self, static=False, mcp_package=None):
        migrations = sorted((self.root / 'services/api/prisma/migrations').glob('*/migration.sql'))
        require(bool(migrations), 'Missing real Prisma migrations')
        assert_safe_migrations(migrations)
        assert_project(self.root)
        validate_skills(self.root)
        self.command('quality-tests', [sys.executable, '-B', '-m', 'unittest', 'discover', '-s', 'scripts/quality', '-p', 'test_*.py'])
        if static:
            return
        url = urlparse(self.env.get('TEST_DATABASE_URL', ''))
        require(url.scheme in ('postgresql', 'postgres') and url.hostname in ('127.0.0.1', 'localhost')
            and url.path == '/ustadesk_test', 'Dedicated loopback ustadesk_test is required')
        self.env['DATABASE_URL'] = self.env['TEST_DATABASE_URL']
        self.command('prisma-validate', ['npm', 'run', 'prisma:validate', '-w', 'services/api'])
        self.command('prisma-generate', ['npm', 'run', 'prisma:generate', '-w', 'services/api'])
        self.command('lint', ['npm', 'run', 'lint'])
        self.command('application-tests', ['npm', 'test', '--', '--maxWorkers=1', '--reporter=default', '--reporter=json', '--outputFile=' + str(self.evidence / 'vitest.json')])
        assertions = assert_test_report(self.evidence / 'vitest.json', 743)
        assert_baseline_suites(self.evidence / 'vitest.json')
        self.results.append({'check': 'actual-vitest-assertions', 'passed': True, 'count': assertions})
        self.command('dependency-audit', ['npm', 'audit', '--audit-level=critical'])
        if mcp_package is not None:
            self.command('expo-cli-compat', ['node', 'tests/compat/expo-mcp-schema.mjs', str(mcp_package)])
        self.command('android-export', ['npm', 'run', 'export:android', '-w', 'apps/mobile', '--', '--output-dir', str(self.evidence / 'android')])
        require(any(p.is_file() and p.stat().st_size for p in (self.evidence / 'android').rglob('*')), 'Empty Android export')
        self.command('portal-build', ['npm', 'run', 'build', '-w', 'apps/customer-web', '--', '--outDir', str(self.evidence / 'portal')])
        require((self.evidence / 'portal/index.html').is_file(), 'Missing portal build')
        # A separate, additive test schema for the independent black-box probe.
        code = "import {isolatedTestUrl} from './tests/integration/test-schema-url.js'; import {prepareTestSchema} from './tests/integration/prepare-test-schema.js'; const url=isolatedTestUrl(process.env.TEST_DATABASE_URL); await prepareTestSchema(url); process.stdout.write(url);"
        prepared = subprocess.run(['node', '--input-type=module', '-e', code], cwd=self.root, env=self.env,
            capture_output=True, timeout=150)
        (self.evidence / 'probe-schema.log').write_bytes(prepared.stderr)
        require(prepared.returncode == 0, 'Probe schema preparation failed; existing data preserved')
        probe_url = prepared.stdout.decode()
        parsed = urlparse(probe_url)
        require(parsed.hostname == url.hostname and parsed.path == '/ustadesk_test', 'Invalid probe test URL')
        probe_env = dict(self.env, DATABASE_URL=probe_url, TEST_DATABASE_URL=probe_url)
        self.command('http-db-probe', [sys.executable, '-B', 'scripts/quality/probe.py', '--root', str(self.root),
            '--stage', '09', '--evidence', str(self.evidence)], env=probe_env)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--static', action='store_true', help='SQL, Skills and Python tests only; no app/database/build checks')
    parser.add_argument('--mcp-package', type=Path, help='Optional offline Expo MCP fixture package.json; see tests/compat/expo-mcp-schema.mjs')
    args = parser.parse_args()
    if args.static and args.mcp_package:
        parser.error('--mcp-package requires full checks')
    checks = Checks()
    passed = False
    try:
        checks.run(static=args.static, mcp_package=args.mcp_package)
        passed = True
        print('PASS:', 'static checks' if args.static else 'full local quality checks', 'evidence:', checks.evidence)
        return 0
    except (RuntimeError, OSError, subprocess.SubprocessError) as exc:
        print('FAIL:', type(exc).__name__, str(exc), 'evidence:', checks.evidence, file=sys.stderr)
        return 2
    finally:
        atomic(checks.evidence / 'result.json', {'passed': passed, 'scope': 'static' if args.static else 'full', 'checks': checks.results})


if __name__ == '__main__':
    sys.exit(main())
