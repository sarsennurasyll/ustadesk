"""Preserve static baseline guards independently of the retired queue."""
from pathlib import Path
import shutil
import unittest
from artifacts import assert_project, BASELINE_FILES, BASELINE_MODULES
from common import GateFailure
from policy_fixture import PolicyFixture, SOURCE


class ArtifactTests(PolicyFixture, unittest.TestCase):
    def setUp(self):
        super().setUp()
        for relative in BASELINE_FILES:
            destination = self.root / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(SOURCE / relative, destination)
        for name in BASELINE_MODULES:
            path = self.root / 'services/api/src/modules' / name
            path.mkdir(parents=True, exist_ok=True)
            (path / 'synthetic.js').write_text('export const synthetic = true;\n')
        for name in ['unit', 'integration']:
            path = self.root / 'tests' / name
            path.mkdir(parents=True, exist_ok=True)
            (path / 'synthetic.test.js').write_text('/* Pure filesystem gate fixture, never executed as app tests. */\n')

    def test_current_baseline_files_contracts_and_modules_pass(self):
        assert_project(self.root)

    def test_missing_module_and_empty_contract_are_rejected(self):
        path = self.root / 'services/api/src/modules/auth/synthetic.js'
        path.unlink()  # Test-owned filesystem fixture only.
        with self.assertRaisesRegex(GateFailure, 'Missing/empty JS module'):
            assert_project(self.root)
        path.write_text('export const synthetic = true;\n')
        (self.root / 'docs/openapi.json').write_text('{}\n')
        with self.assertRaisesRegex(GateFailure, 'OpenAPI contract missing'):
            assert_project(self.root)

    def test_typescript_and_source_escape_are_still_rejected(self):
        path = self.root / 'apps/mobile/synthetic.ts'
        path.write_text('export const synthetic = true;\n')
        with self.assertRaisesRegex(GateFailure, 'must be JavaScript'):
            assert_project(self.root)
        path.unlink()  # Test-owned source only.
        path = self.root / 'apps/mobile/outside.js'
        path.symlink_to(SOURCE / 'package.json')
        with self.assertRaisesRegex(GateFailure, 'symlink outside'):
            assert_project(self.root)
