"""Explicit service command interruption and private ENV safety."""
import contextlib
import io
import json
import os
from pathlib import Path
import signal
import sys
import unittest
from unittest import mock
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'dev'))
import local
from services import LocalServices
from policy_fixture import PolicyFixture


class DevCommandTests(PolicyFixture, unittest.TestCase):
    def test_sigterm_records_interruption_without_touching_legacy_evidence(self):
        service = LocalServices(self.root)
        witness = self.root / '.local/legacy-states/witness.json'
        witness.write_text('{"status":"completed"}\n')
        original = witness.read_bytes()
        previous = signal.getsignal(signal.SIGTERM)
        def interrupted_operation():
            os.kill(os.getpid(), signal.SIGTERM)
            self.fail('Signal must interrupt before this line')
        with mock.patch.object(service, 'check_existing', side_effect=interrupted_operation), \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(local.check_services(service), 130)
        self.assertEqual(witness.read_bytes(), original)
        self.assertEqual(signal.getsignal(signal.SIGTERM), previous)
        result = json.loads((service.directory / 'services-check.json').read_text())
        self.assertFalse(result['passed'])
        self.assertFalse(result['development_started'])

    def test_private_environment_permissions_and_symlink_required(self):
        path = self.root / '.local/runtime.env'
        path.write_text('SYNTHETIC_VALUE=placeholder\n')
        path.chmod(0o644)
        with self.assertRaisesRegex(RuntimeError, 'Private'):
            local.load_environment(self.root)
        path.chmod(0o600)
        env = local.load_environment(self.root)
        self.assertEqual(env['SYNTHETIC_VALUE'], 'placeholder')
        self.assertEqual(env['NOTIFICATIONS_EXTERNAL_ENABLED'], 'false')
        self.assertEqual(env['CHECKPOINT_DISABLE'], '1')
        self.assertEqual(env['TMPDIR'], str(self.root / '.local/tmp'))
        path.unlink()  # Test-owned ENV only.
        path.symlink_to(self.root / 'README.md')
        with self.assertRaisesRegex(RuntimeError, 'Private'):
            local.load_environment(self.root)

    def test_failed_service_check_cannot_report_success(self):
        service = LocalServices(self.root)
        with mock.patch.object(service, 'check_existing', side_effect=RuntimeError('synthetic service unavailable')), \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(local.check_services(service), 2)
        result = json.loads((service.directory / 'services-check.json').read_text())
        self.assertFalse(result['passed'])
        self.assertEqual(result['reason'], 'synthetic service unavailable')
        self.assertFalse(result['development_started'])
