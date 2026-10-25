"""npm metadata regression and publication recovery using only local remotes."""
import copy
import hashlib
import json
import unittest
from unittest import mock
import source_policy as github_sync
from source_policy import SyncError
from policy_fixture import PolicyFixture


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
    setUp = PolicyFixture.setUp
    tearDown = PolicyFixture.tearDown
    git = PolicyFixture.git
    git_global = PolicyFixture.git_global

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
                (self.root / '.local/runtime.env').write_text(('JWT_ACCESS_' + 'SECRET') + '=' + secret + '\n')
                lock['extra'] = secret
            with self.subTest(kind=kind), self.assertRaises(SyncError):
                self.scan(lock)

    def test_malformed_and_duplicate_key_lockfiles_receive_no_exception(self):
        valid = json.dumps(npm_lock())
        for data in [valid[:-1], valid[:-1] + ',"packages":{}}']:
            with self.subTest(duplicate=data.endswith('{}}')), self.assertRaisesRegex(SyncError, 'personal dataset'):
                self.sync.scan_content('package-lock.json', data.encode())
