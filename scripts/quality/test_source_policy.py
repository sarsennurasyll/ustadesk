"""Real indexes/history, adversarial content; no production Git mutation."""
import hashlib
import json
from pathlib import Path
import unittest
from unittest import mock
from source_policy import SourcePolicy, SyncError, URL
from policy_fixture import PolicyFixture


class SourcePolicyTests(PolicyFixture, unittest.TestCase):
    def test_env_database_artifacts_and_private_evidence_rejected(self):
        for relative in ['.env', 'local.sqlite', 'customers.csv', 'backup.dump', 'build/app.js',
                         '.local/runtime.env', '.codex-progress/github/01-03.json']:
            with self.subTest(path=relative), self.assertRaises(SyncError):
                self.sync.scan_content(relative, b'synthetic')

    def test_secrets_customer_phone_and_runtime_keys_rejected(self):
        values = [('settings.js', ('const pass' + 'word = ' + repr('Production' + 'Credential9') + ';').encode()),
            ('settings.js', ('export const key = ' + repr('gh' + 'p_' + 'a' * 30) + ';').encode()),
            ('customers.json', json.dumps({'phone': '+' + '77012345678'}).encode())]
        for path, data in values:
            with self.subTest(path=path), self.assertRaises(SyncError):
                self.sync.scan_content(path, data)
        secret = 'synthetic-runtime-' + 'q' * 40
        (self.root / '.local/runtime.env').write_text('JWT_ACCESS_' + 'SECRET' + '=' + secret + '\n')
        with self.assertRaisesRegex(SyncError, 'runtime secret'):
            self.sync.scan_content('source.js', ('export const x = ' + repr(secret)).encode())

    def test_removed_secret_and_pii_in_unpublished_history_still_block(self):
        for data, reason in [(('const pass' + 'word = ' + repr('Production' + 'Credential9') + ';'), 'credential'),
                (json.dumps({'email': 'synthetic' + '@' + 'customer-domain.com'}), 'personal dataset')]:
            with self.subTest(reason=reason):
                self.git('add', '.')
                self.git('commit', '-q', '--allow-empty', '-m', 'synthetic safe base')
                base = self.git('rev-parse', 'HEAD')
                path = self.root / 'customers.json'
                path.write_text(data)
                self.git('add', '.')
                self.git('commit', '-q', '-m', 'synthetic unsafe ancestor')
                path.write_text('{}\n')
                self.git('add', '.')
                self.git('commit', '-q', '-m', 'synthetic clean tip')
                with self.assertRaisesRegex(SyncError, reason):
                    self.sync.scan_history(base)
                self.assertEqual(self.git('ls-remote', '--refs', 'origin'), '')

    def test_staged_bytes_checked_even_if_worktree_cleaned(self):
        path = self.root / 'source.js'
        path.write_text('const pass' + 'word = ' + repr('Production' + 'Credential9'))
        self.git('add', '.')
        before = self.git('write-tree')
        path.write_text('export const safe = true;\n')
        with self.assertRaisesRegex(SyncError, 'credential'):
            self.sync.scan_index(run_gitleaks=False)
        self.assertEqual(self.git('write-tree'), before)
        self.assertIsNone(self.sync.head())

    def test_main_master_detached_and_wrong_remote_blocked(self):
        for branch in ['main', 'master']:
            self.git('symbolic-ref', 'HEAD', 'refs/heads/' + branch)
            with self.assertRaises(SyncError):
                self.sync.assert_branch()
        with self.assertRaises(SyncError):
            self.sync.validate_urls([URL], ['https://example.test/unrelated.git'])
        with self.assertRaises(SyncError):
            self.sync.validate_remote()  # Local test remote is deliberately not GitHub.

    def test_checked_safe_index_can_be_committed_and_pushed_manually_to_mock_remote(self):
        self.git('add', '.')
        before = self.git('write-tree')
        self.sync.check_staged_whitespace(self.sync.env)
        self.sync.scan_index(run_gitleaks=False)
        self.assertEqual(self.git('write-tree'), before)
        self.assertIsNone(self.sync.head())
        self.git('commit', '-q', '-m', 'test(quality): проверен безопасный локальный индекс')
        sha = self.git('rev-parse', 'HEAD')
        self.git('push', '-q', 'origin', 'HEAD:refs/heads/codex/ustadesk-development')
        actual = self.git_global(['--git-dir', str(self.remote), 'rev-parse', 'refs/heads/codex/ustadesk-development']).decode().strip()
        self.assertEqual(actual, sha)
        self.assertEqual(self.git('rev-list', '--count', 'HEAD'), '1')

    def test_scanner_ignores_allow_comments_and_redacts_report(self):
        report = self.root / '.local/redacted.json'
        calls = []
        def boundary(args, **kwargs):
            calls.append(args)
            report.write_text(json.dumps([{'RuleID':'synthetic', 'File':'source.js', 'StartLine':1,
                'Secret':'synthetic-sensitive-value', 'Match':'do not keep'}]))
            return 0, b''
        self.sync.run = boundary
        self.sync.gitleaks(self.root, report)
        self.assertIn('--ignore-gitleaks-allow', calls[0])
        self.assertIn('--gitleaks-ignore-path', calls[0])
        self.assertNotIn('synthetic-sensitive-value', report.read_text())
        self.assertNotIn('do not keep', report.read_text())

    def migration(self, data=b'CREATE TABLE synthetic (id integer);\n\n'):
        relative = 'services/api/prisma/migrations/202610230001_owner_auth/migration.sql'
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return relative, path

    def test_migration_eof_preserves_bytes_and_checksum_without_config_change(self):
        relative, path = self.migration()
        data = path.read_bytes()
        before = self.git('config', '--get', 'core.whitespace', check=False)
        self.stage_check()
        self.git('commit', '-q', '-m', 'synthetic immutable migration')
        self.assertEqual(self.git_global(['-C', str(self.root), 'show', 'HEAD:' + relative]), data)
        self.assertEqual(hashlib.sha256(path.read_bytes()).digest(), hashlib.sha256(data).digest())
        self.assertEqual(self.git('config', '--get', 'core.whitespace', check=False), before)
        report = json.loads((self.sync.logs / 'whitespace-review.json').read_text())
        self.assertEqual(len(report['migration_eof_only']), 1)
        self.assertTrue(report['passed'])

    def test_other_whitespace_blocks_without_source_values_in_report(self):
        cases = [('feature.js', 'export const marker = "synthetic-sensitive-marker";  \n', 'trailing whitespace'),
            ('feature.js', 'export const ready = true;\n\n', 'new blank line at EOF'),
            ('services/api/prisma/schema.sql', 'CREATE TABLE synthetic (id int);\n\n', 'new blank line at EOF')]
        for relative, data, reason in cases:
            with self.subTest(path=relative, reason=reason):
                path = self.root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(data)
                self.git('add', '.')
                with self.assertRaisesRegex(SyncError, reason):
                    self.sync.check_staged_whitespace(self.sync.env)
                self.assertNotIn('synthetic-sensitive-marker', (self.sync.logs / 'whitespace-review.json').read_text())
                path.write_text('synthetic\n')
        self.assertIsNone(self.sync.head())

    def test_migration_indent_mixed_file_error_and_secret_remain_blocking(self):
        _, path = self.migration(b'CREATE TABLE synthetic (\n \tid integer\n);\n\n')
        with self.assertRaisesRegex(SyncError, 'space before tab'):
            self.stage_check()
        path.write_bytes(b'CREATE TABLE synthetic (id integer);\n\n')
        (self.root / 'feature.js').write_text('export const ready = true;  \n')
        with self.assertRaisesRegex(SyncError, 'whitespace'):
            self.stage_check()
        (self.root / 'feature.js').write_text('export const ready = true;\n')
        path.write_text('CREATE TABLE synthetic (id integer);\n-- ' + 'gh' + 'p_' + 'q' * 30 + '\n\n')
        with self.assertRaisesRegex(SyncError, 'secret'):
            self.stage_check()
        self.assertIsNone(self.sync.head())

    def test_symlinks_and_executable_skill_resources_rejected(self):
        (self.root / 'escape.js').symlink_to(self.root / 'README.md')
        with self.assertRaises(SyncError):
            self.stage_check()
        with self.assertRaises(SyncError):
            self.sync.scan_content('.agents/skills/ustadesk-context/run.py', b'print(1)')
