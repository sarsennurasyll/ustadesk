#!/usr/bin/env python3
"""Independent, runner-owned gates. Called under Codex workspace-write sandbox."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import urlparse
sys.path.insert(0, str(Path(__file__).resolve().parent))
from runner import atomic, inside, read_json, stages_for


class GateFailure(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise GateFailure(message)


def migration_tokens(sql):
    """Lex PostgreSQL SQL; keep literal/identifier boundaries, omit comments."""
    i = 0
    while i < len(sql):
        if sql[i].isspace():
            i += 1
        elif sql.startswith('--', i):
            end = re.search(r'[\r\n]', sql[i + 2:])
            i = i + 2 + end.start() if end else len(sql)
        elif sql.startswith('/*', i):
            depth = 1
            i += 2
            while i < len(sql) and depth:
                if sql.startswith('/*', i): depth += 1; i += 2
                elif sql.startswith('*/', i): depth -= 1; i += 2
                else: i += 1
            require(depth == 0, 'Unterminated SQL block comment')
        elif sql[i] in "'\"" or (sql[i:i + 1].upper() == 'E' and sql[i + 1:i + 2] == "'"):
            escape = sql[i] not in "'\""
            if escape: i += 1
            quote = sql[i]
            i += 1
            while i < len(sql):
                if escape and sql[i] == '\\': i += 2
                elif sql[i] == quote:
                    if sql[i + 1:i + 2] == quote: i += 2
                    else: i += 1; break
                else: i += 1
            else:
                raise GateFailure('Unterminated SQL quoted value')
            yield ('IDENT' if quote == '"' else 'LITERAL', '')
        elif sql[i] == '$' and (tag := re.match(r'\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$', sql[i:])):
            delimiter = tag.group()
            end = sql.find(delimiter, i + len(delimiter))
            require(end >= 0, 'Unterminated SQL dollar-quoted value')
            i = end + len(delimiter)
            yield ('LITERAL', '')
        elif sql[i].isalpha() or sql[i] == '_':
            start = i
            i += 1
            while i < len(sql) and (sql[i].isalnum() or sql[i] in '_$'): i += 1
            yield ('WORD', sql[start:i].upper())
        else:
            yield ('SYMBOL', sql[i])
            i += 1


# Explicit maintenance review of the ENTIRE immutable SQL file, not a general
# exception for functions/triggers. Any byte change requires a new review.
# This migration only creates three ledger tables, indexes, restrictive FKs and
# bounds; its trigger function always RAISEs 23514, with no writes/dynamic SQL,
# SECURITY DEFINER, or external effects. Three BEFORE UPDATE OR DELETE triggers
# reject changes to Payment, Refund and RepairDiscount. Existing data is untouched.
REVIEWED_MIGRATIONS = {
    '202610230014_payments': '64eb84b46e4f6ef1df62aa68a05d2675c9e9f7bd544d88fdf9fb8fa64f5f151d',
}


def assert_safe_migrations(migrations):
    for path in migrations:
        data = path.read_bytes()
        reviewed = REVIEWED_MIGRATIONS.get(path.parent.name) if path.name == 'migration.sql' else None
        if reviewed:
            require(hashlib.sha256(data).hexdigest() == reviewed,
                    'Reviewed migration checksum changed; manual review required: ' + str(path))
            continue
        statement = []
        tokens = list(migration_tokens(data.decode())) + [('SYMBOL', ';')]
        for token in tokens:
            if token != ('SYMBOL', ';'):
                statement.append(token)
                continue
            words = [value if kind == 'WORD' else None for kind, value in statement]
            head = [word for word in words[:5] if word is not None]
            # Opaque executable bodies cannot be treated as harmless string data.
            opaque = bool(head and head[0] in {'DO', 'CALL', 'EXECUTE', 'PREPARE'})
            opaque |= bool(head and head[0] == 'CREATE' and any(w in {'FUNCTION', 'PROCEDURE'} for w in head[1:4]))
            opaque |= bool(head and head[0] == 'SET' and 'STANDARD_CONFORMING_STRINGS' in words)
            require(not opaque and ('SYMBOL', '\\') not in statement,
                    'Procedural/dynamic SQL requires manual review: ' + str(path))
            ddl = words[:2] == ['ALTER', 'TABLE'] or (head and head[0] == 'CREATE' and 'TABLE' in head[1:4])
            for index, word in enumerate(words):
                if word not in {'DROP', 'TRUNCATE', 'DELETE'}:
                    continue
                safe_fk = (word == 'DELETE' and ddl and index > 0 and words[index - 1] == 'ON'
                    and 'REFERENCES' in words[:index - 1]
                    and (words[index + 1:index + 2] == ['RESTRICT'] or words[index + 1:index + 3] == ['NO', 'ACTION']))
                require(safe_fk, 'Non-additive/destructive SQL is not allowed in automatic migrations: ' + str(path))
            statement = []


def assert_test_report(path, minimum):
    report = read_json(path)
    require(report.get('success') is True, 'Vitest success != true: ' + str(path))
    require(report.get('numTotalTests', 0) >= minimum, 'Too few tests: ' + str(path))
    for key in ['numFailedTests', 'numPendingTests', 'numTodoTests', 'numFailedTestSuites']:
        require(report.get(key, 0) == 0, 'Failed/skipped/todo tests: ' + key)
    assertions = [a for result in report.get('testResults', []) for a in result.get('assertionResults', [])]
    require(len(assertions) >= minimum, 'No actual Vitest assertions')
    require(all(a.get('status') == 'passed' for a in assertions), 'Non-passed assertion in ' + str(path))
    require(report.get('numPassedTests') == report.get('numTotalTests'), 'Not every test passed')
    return len(assertions)


class Verifier:
    def __init__(self, root, stage, evidence):
        self.root, self.stage, self.evidence = root, stage, evidence
        require(inside(root, evidence) and evidence.is_dir(), 'Unsafe evidence path')
        self.stages = stages_for(root)[:int(stage)]
        self.env = os.environ.copy()
        test_url = self.env.get('TEST_DATABASE_URL', '')
        url = urlparse(test_url)
        require(url.scheme in ['postgresql', 'postgres'] and url.hostname in ['127.0.0.1', 'localhost'], 'Tests require loopback PostgreSQL')
        require(url.path == '/ustadesk_test', 'Only dedicated ustadesk_test DB is allowed')
        self.env.update(DATABASE_URL=test_url, NODE_ENV='test', CI='1', NOTIFICATIONS_EXTERNAL_ENABLED='false')
        self.results = []

    def command(self, name, args, cwd=None, env=None):
        print('CHECK', name, flush=True)
        started = time.monotonic()
        with (self.evidence / (name + '.log')).open('wb') as stream:
            result = subprocess.run(args, cwd=cwd or self.root, env=env or self.env,
                                    stdout=stream, stderr=subprocess.STDOUT, timeout=900)
        self.results.append({'check': name, 'exit_code': result.returncode, 'seconds': round(time.monotonic()-started, 2)})
        require(result.returncode == 0, name + ' failed; see ' + name + '.log')

    def cli(self, relative, workspace=None):
        options = [self.root / 'node_modules' / relative]
        if workspace:
            options.append(self.root / workspace / 'node_modules' / relative)
        for option in options:
            if option.is_file() and inside(self.root, option):
                return str(option)
        raise GateFailure('Missing installed tool ' + relative + '; do not download during verification')

    def artifacts(self):
        for stage in self.stages:
            for relative in stage['files']:
                path = self.root / relative
                require(inside(self.root, path) and path.is_file() and path.stat().st_size > 0, 'Missing/unsafe artifact: ' + relative)
            for name in stage['modules']:
                directory = self.root / 'services/api/src/modules' / name
                require(directory.is_dir() and inside(self.root, directory), 'Missing module ' + name)
                require(any(directory.rglob('*.js')), 'Empty JS module ' + name)
        package = read_json(self.root / 'package.json')
        require(package.get('private') is True, 'Monorepo must be private')
        for script in ['lint', 'test:unit', 'test:integration', 'test:acceptance']:
            require(bool(package.get('scripts', {}).get(script)), 'Missing npm script ' + script)
        require(bool(package.get('workspaces')), 'npm workspaces missing')
        lock = read_json(self.root / 'package-lock.json')
        require(lock.get('lockfileVersion', 0) >= 2 and bool(lock.get('packages')), 'Empty/invalid dependency lockfile')
        schema = (self.root / 'services/api/prisma/schema.prisma').read_text()
        require(re.search(r'provider\s*=\s*"postgresql"', schema), 'Prisma PostgreSQL required')
        migration_dir = self.root / 'services/api/prisma/migrations'
        migrations = list(migration_dir.glob('*/migration.sql'))
        require(bool(migrations), 'No real Prisma migration SQL files')
        assert_safe_migrations(migrations)
        require(any('CREATE TABLE' in p.read_text().upper() for p in migrations), 'Migrations do not create tables')
        for source in ['apps/mobile', 'apps/customer-web', 'services/api/src', 'packages/shared']:
            for path in (self.root / source).rglob('*'):
                if any(part in ['node_modules', 'dist', '.expo'] for part in path.parts):
                    continue
                require(not path.is_symlink() or inside(self.root, path), 'Source symlink outside repository')
                require(path.suffix not in ['.ts', '.tsx'], 'Application sources must be JavaScript: ' + str(path))
        for directory in ['tests/unit', 'tests/integration']:
            require(any((self.root / directory).rglob('*.test.js')), 'Missing real tests in ' + directory)
        api = read_json(self.root / 'docs/openapi.json')
        require(str(api.get('openapi', '')).startswith('3.') and bool(api.get('paths')), 'OpenAPI contract missing')
        self.results.append({'check': 'artifacts', 'passed': True})

    def tests(self, label, paths, minimum):
        result = self.evidence / (label + '.json')
        self.command(label, ['node', self.cli('vitest/vitest.mjs'), 'run', *paths,
                             '--reporter=json', '--outputFile=' + str(result)])
        count = assert_test_report(result, minimum)
        self.results.append({'check': label + '-report', 'assertions': count, 'passed': True})
        return read_json(result)

    def run(self):
        self.artifacts()
        prisma = self.cli('prisma/build/index.js', 'services/api')
        self.command('prisma-validate', ['node', prisma, 'validate', '--schema', 'services/api/prisma/schema.prisma'])
        # Additive migrate deploy only, on the dedicated local test DB. Never reset.
        self.command('test-db-migrations', ['node', prisma, 'migrate', 'deploy', '--schema', 'services/api/prisma/schema.prisma'])
        self.command('prisma-generate', ['node', prisma, 'generate', '--schema', 'services/api/prisma/schema.prisma'])
        self.command('lint', ['node', self.cli('eslint/bin/eslint.js'), '.', '--max-warnings=0'])
        self.tests('unit', ['tests/unit'], 1)
        self.tests('integration', ['tests/integration'], 1)
        suites = ['tests/acceptance/stage-' + s['id'] + '.test.js' for s in self.stages]
        report = self.tests('acceptance', suites, sum(s['min_acceptance_tests'] for s in self.stages))
        for stage in self.stages:
            suffix = '/tests/acceptance/stage-' + stage['id'] + '.test.js'
            rows = [r for r in report['testResults'] if str(r.get('name', '')).replace('\\', '/').endswith(suffix)]
            require(len(rows) == 1 and len(rows[0].get('assertionResults', [])) >= stage['min_acceptance_tests'], 'Missing/too few tests for stage ' + stage['id'])
        mobile = self.evidence / 'mobile-export'
        self.command('expo-android-export', ['node', self.cli('expo/bin/cli', 'apps/mobile'), 'export',
                                           '--platform', 'android', '--output-dir', str(mobile)], cwd=self.root / 'apps/mobile')
        require(mobile.is_dir() and any(p.is_file() and p.stat().st_size for p in mobile.rglob('*')), 'Expo export is empty')
        if int(self.stage) >= 7:
            web = self.evidence / 'customer-web'
            self.command('customer-web-build', ['node', self.cli('vite/bin/vite.js', 'apps/customer-web'),
                                               'build', '--outDir', str(web)], cwd=self.root / 'apps/customer-web')
            require((web / 'index.html').is_file(), 'Customer web build missing index.html')
        self.command('independent-http-probe', ['python3', str(self.root / 'scripts/automation/probe.py'),
                                               '--root', str(self.root), '--stage', self.stage,
                                               '--evidence', str(self.evidence)])
        self.results.append({'check': 'all-required-gates', 'passed': True})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--stage', choices=[f'{i:02}' for i in range(1,10)], required=True)
    parser.add_argument('--evidence', type=Path, required=True)
    args = parser.parse_args()
    verifier = None
    try:
        verifier = Verifier(args.root.resolve(), args.stage, args.evidence.resolve())
        verifier.run()
        atomic(args.evidence / 'result.json', {'stage': args.stage, 'passed': True, 'checks': verifier.results})
        print('PASS: independent stage gates complete', flush=True)
        return 0
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        print('FAIL:', exc, file=sys.stderr, flush=True)
        if inside(args.root, args.evidence):
            atomic(args.evidence / 'result.json', {'stage': args.stage, 'passed': False, 'error': str(exc), 'checks': verifier.results if verifier else []})
        return 1


if __name__ == '__main__':
    sys.exit(main())
