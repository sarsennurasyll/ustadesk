"""npm metadata regression and publication recovery using only local remotes."""
import copy
import hashlib
import json
import unittest
from unittest import mock
import github_sync
from github_sync import SyncError
import test_github_sync as git_tests


def public_notice():
    # Public registry text, with contact split to keep diagnostic output redacted.
    return ('Old versions of glob are not supported, and contain widely publicized security '
            'vulnerabilities, which have been fixed in the current version. Please update. '
            'Support for old versions may be purchased (at exorbitant rates) by contacting '
            + 'i' + '@' + 'izs' + '.me')


def npm_lock():
    return {'name': 'synthetic-lockfile-test', 'lockfileVersion': 3, 'packages': {
        '': {'name': 'synthetic-lockfile-test'},
        'node_modules/glob': {'version': '7.2.3', 'resolved': 'https://registry.npmjs.org/glob/-/glob-7.2.3.tgz',
                              'deprecated': public_notice()},
        'node_modules/@example/library': {'version': '1.0.0',
            'resolved': 'https://registry.npmjs.org/@example/library/-/library-1.0.0.tgz'}}}


class LockfilePolicyTests(unittest.TestCase):
    setUp = git_tests.GitHubTests.setUp
    tearDown = git_tests.GitHubTests.tearDown
    git = git_tests.GitHubTests.git
    git_global = git_tests.GitHubTests.git_global

    def scan(self, lock, path='package-lock.json'):
        self.sync.scan_content(path, json.dumps(lock).encode())

    def test_original_heuristic_reproduces_glob_metadata_block(self):
        self.assertEqual(hashlib.sha256(public_notice().encode()).hexdigest(), github_sync.GLOB_PUBLIC_DEPRECATION_SHA256)
        with mock.patch.object(github_sync, 'email_policy_text', side_effect=lambda relative, text: text), \
             self.assertRaisesRegex(SyncError, 'Possible personal dataset'):
            self.scan(npm_lock())
        self.scan(npm_lock())

    def test_standard_v2_v3_nested_glob_notices_and_scoped_urls_pass(self):
        for version in [2, 3]:
            lock = npm_lock()
            lock['lockfileVersion'] = version
            lock['packages']['apps/mobile/node_modules/glob'] = copy.deepcopy(lock['packages']['node_modules/glob'])
            self.scan(lock)

    def test_contact_outside_exact_deprecated_field_is_still_blocked(self):
        for key in ['customers', 'author', 'email', 'description']:
            lock = npm_lock()
            lock[key] = 'i' + '@' + 'izs' + '.me'
            with self.subTest(field=key), self.assertRaisesRegex(SyncError, 'personal dataset'):
                self.scan(lock)

    def test_changed_notice_or_source_or_package_gets_no_metadata_exception(self):
        for change in ['notice', 'resolved', 'package', 'file', 'version']:
            lock = npm_lock()
            entry = lock['packages']['node_modules/glob']
            path = 'package-lock.json'
            if change == 'notice': entry['deprecated'] += ' extra contact'
            if change == 'resolved': entry['resolved'] = 'https://registry.example.test/glob.tgz'
            if change == 'package': lock['packages']['node_modules/other'] = lock['packages'].pop('node_modules/glob')
            if change == 'file': path = 'customers.json'
            if change == 'version': entry['version'] = '8.0.0'
            with self.subTest(change=change), self.assertRaisesRegex(SyncError, 'personal dataset'):
                self.scan(lock, path)

    def test_nonreserved_customer_email_keys_and_escaped_values_stay_blocked(self):
        address = 'synthetic-person' + '@' + 'customer-domain.com'
        for field in ['value', 'key', 'escaped']:
            lock = npm_lock()
            lock['customers'] = {address: 'synthetic'} if field == 'key' else [{'email': address}]
            data = json.dumps(lock)
            if field == 'escaped': data = data.replace('@', '\\u0040')
            with self.subTest(field=field), self.assertRaisesRegex(SyncError, 'personal dataset'):
                self.sync.scan_content('package-lock.json', data.encode())

    def test_reserved_synthetic_customer_contact_remains_allowed(self):
        lock = npm_lock()
        lock['customers'] = [{'email': 'synthetic@example.test'}]
        self.scan(lock)

    def test_metadata_does_not_hide_secret_phone_or_runtime_credential(self):
        for kind in ['token', 'password', 'phone', 'runtime']:
            lock = npm_lock()
            if kind == 'token': lock['extra'] = 'gh' + 'p_' + 'z' * 30
            if kind == 'password': lock['api'] = {'pass' + 'word': 'Production' + 'Credential9'}
            if kind == 'phone': lock['customer'] = {'phone': '+' + '77012345678'}
            if kind == 'runtime':
                secret = 'synthetic-runtime-' + 'q' * 40
                (self.root / '.codex-progress/runtime.env').write_text(('JWT_ACCESS_' + 'SECRET') + '=' + secret + '\n')
                lock['extra'] = secret
            with self.subTest(kind=kind), self.assertRaises(SyncError):
                self.scan(lock)

    def test_malformed_and_duplicate_key_lockfiles_receive_no_exception(self):
        valid = json.dumps(npm_lock())
        for data in [valid[:-1], valid[:-1] + ',"packages":{}}']:
            with self.subTest(duplicate=data.endswith('{}}')), self.assertRaisesRegex(SyncError, 'personal dataset'):
                self.sync.scan_content('package-lock.json', data.encode())

    def test_local_publication_01_03_and_crash_recovery_keep_single_commit(self):
        for identifier in ['01-01', '01-02']:
            (self.root / 'feature.js').write_text('export const task = ' + repr(identifier) + ';\n')
            task = {'id': identifier, 'parent_stage': '01', 'title': 'Synthetic task',
                    'commit': 'feat(setup): подготовлено основание ' + identifier}
            self.sync.synchronize(task, 'synthetic-evidence-' + identifier, self.sync.snapshot())
        before = self.git('rev-parse', 'HEAD')
        (self.root / 'package-lock.json').write_text(json.dumps(npm_lock()) + '\n')
        task = {'id': '01-03', 'parent_stage': '01', 'title': 'Mobile shell',
                'commit': 'feat(mobile): добавлена навигация мобильного приложения'}
        snapshot = self.sync.snapshot()
        with mock.patch.object(github_sync, 'email_policy_text', side_effect=lambda relative, text: text), \
             self.assertRaisesRegex(SyncError, 'personal dataset'):
            self.sync.synchronize(task, 'synthetic-evidence-01-03', snapshot)
        self.assertIsNone(self.sync.journal('01-03'))
        self.assertEqual(self.git('rev-parse', 'HEAD'), before)
        self.sync.crash_at = 'after_commit'
        with self.assertRaises(git_tests.InjectedCrash):
            self.sync.synchronize(task, 'synthetic-evidence-01-03', snapshot)
        sha = self.git('rev-parse', 'HEAD')
        replay = git_tests.LocalSync(self.root, self.remote)
        result = replay.synchronize(task, 'synthetic-evidence-01-03', snapshot)
        self.assertEqual(result['commit'], sha)
        self.assertEqual(self.git_global(['--git-dir', str(self.remote), 'rev-parse', github_sync.REF]).decode().strip(), sha)
        self.assertEqual(self.git('rev-list', '--count', 'HEAD'), '3')
        self.assertIn('UstaDesk-Task: 01-03', self.git('show', '-s', '--format=%B', sha))

    def test_unpublished_history_with_pii_in_lockfile_still_blocks(self):
        lock = npm_lock()
        lock['customers'] = [{'email': 'synthetic-person' + '@' + 'customer-domain.com'}]
        path = self.root / 'package-lock.json'
        path.write_text(json.dumps(lock))
        self.git('add', '.')
        self.git('commit', '-q', '-m', 'synthetic unsafe ancestor')
        path.write_text(json.dumps(npm_lock()))
        self.git('add', '.')
        self.git('commit', '-q', '-m', 'synthetic current clean tree')
        (self.root / 'feature.js').write_text('export const added = true;\n')
        stage = {'id': '01-03', 'parent_stage': '01', 'title': 'Mobile',
                 'commit': 'feat(mobile): добавлена навигация мобильного приложения'}
        with self.assertRaisesRegex(SyncError, 'personal dataset'):
            self.sync.synchronize(stage, 'synthetic-evidence', self.sync.snapshot())
        self.assertEqual(self.git('ls-remote', '--refs', 'origin', github_sync.REF), '')
