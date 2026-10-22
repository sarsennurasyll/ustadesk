"""Publication whitespace policy: real local indexes/commits, mock remotes only."""
import hashlib
import json
import unittest
from github_sync import SyncError
import test_github_sync as legacy


class GitWhitespaceTests(unittest.TestCase):
    setUp = legacy.GitHubTests.setUp
    tearDown = legacy.GitHubTests.tearDown
    git = legacy.GitHubTests.git
    git_global = legacy.GitHubTests.git_global
    publish = legacy.GitHubTests.publish
    count = legacy.GitHubTests.count
    remote_head = legacy.GitHubTests.remote_head
    reject_push = legacy.GitHubTests.reject_push

    def migration(self, data=b'CREATE TABLE synthetic (id integer);\n\n'):
        relative = 'services/api/prisma/migrations/202610230001_owner_auth/migration.sql'
        path = self.root/relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return relative, path

    def test_migration_terminal_blank_line_preserves_bytes_checksum_and_commit_blob(self):
        relative, path = self.migration()
        original = path.read_bytes()
        digest = hashlib.sha256(original).hexdigest()
        before_config = self.git('config', '--get', 'core.whitespace', check=False)
        result = self.publish()
        self.assertEqual(self.remote_head(), result['commit'])
        self.assertEqual(self.git_global(['-C', str(self.root), 'show', 'HEAD:'+relative]), original)
        self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), digest)
        self.assertEqual(self.git('config', '--get', 'core.whitespace', check=False), before_config)
        review = json.loads((self.sync.logs/'whitespace-review.json').read_text())
        self.assertTrue(review['passed'])
        self.assertEqual(len(review['migration_eof_only']), 1)
        self.assertEqual(self.count(), 1)

    def test_eof_blank_line_in_javascript_still_blocks_before_commit(self):
        (self.root/'feature.js').write_text('export const ready = true;\n\n')
        with self.assertRaisesRegex(SyncError, r'feature.js:2: new blank line at EOF'):
            self.publish()
        self.assertIsNone(self.sync.head())
        self.assertIsNone(self.sync.journal('01'))

    def test_sql_outside_prisma_migrations_gets_no_eof_exception(self):
        path = self.root/'services/api/prisma/schema.sql'
        path.parent.mkdir(parents=True)
        path.write_text('CREATE TABLE synthetic (id integer);\n\n')
        with self.assertRaisesRegex(SyncError, 'new blank line at EOF'):
            self.publish()
        self.assertIsNone(self.sync.head())

    def test_migration_trailing_whitespace_is_still_blocked_and_source_not_logged(self):
        sensitive_text = 'synthetic-sensitive-marker'
        self.migration(('CREATE TABLE synthetic (id integer); -- ' + sensitive_text + '  \n\n').encode())
        with self.assertRaisesRegex(SyncError, 'trailing whitespace'):
            self.publish()
        review = (self.sync.logs/'whitespace-review.json').read_text()
        self.assertNotIn(sensitive_text, review)
        self.assertFalse(json.loads(review)['passed'])
        self.assertIsNone(self.sync.head())

    def test_migration_indent_whitespace_remains_blocking(self):
        self.migration(b'CREATE TABLE synthetic (\n \tid integer\n);\n\n')
        with self.assertRaisesRegex(SyncError, 'space before tab'):
            self.publish()
        self.assertIsNone(self.sync.head())

    def test_mixed_allowed_migration_eof_and_other_file_error_stays_blocked(self):
        self.migration()
        (self.root/'feature.js').write_text('export const ready = true;  \n')
        with self.assertRaisesRegex(SyncError, 'whitespace'):
            self.publish()
        self.assertIsNone(self.sync.head())
        self.assertEqual(self.git('ls-remote', '--refs', 'origin', 'refs/heads/codex/ustadesk-development'), '')

    def test_migration_eof_does_not_bypass_secret_scan(self):
        self.migration(('CREATE TABLE synthetic (id integer);\n-- ' + 'gh' + 'p_' + 'q'*30 + '\n\n').encode())
        with self.assertRaisesRegex(SyncError, 'secret'):
            self.publish()
        self.assertIsNone(self.sync.head())

    def test_rejected_push_recovers_same_commit_and_migration_checksum(self):
        relative, path = self.migration()
        before = path.read_bytes()
        hook = self.reject_push()
        snapshot = self.sync.snapshot()
        with self.assertRaises(SyncError):
            self.publish(snapshot=snapshot)
        sha = self.git('rev-parse', 'HEAD')
        transaction = self.sync.journal('01')['id']
        hook.unlink()  # Only the temporary mock remote's hook.
        replay = legacy.LocalSync(self.root, self.remote)
        result = self.publish(replay, snapshot)
        self.assertEqual(result['commit'], sha)
        self.assertEqual(replay.journal('01')['id'], transaction)
        self.assertEqual(self.count(), 1)
        self.assertEqual(path.read_bytes(), before)
