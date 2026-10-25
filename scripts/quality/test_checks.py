"""Fail-closed quality command/report/environment behavior, no app mocks."""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import sys
import unittest
from unittest import mock
import check
from common import atomic, GateFailure
from reports import assert_baseline_suites, assert_test_report
from policy_fixture import PolicyFixture, SOURCE


class ChecksTests(PolicyFixture, unittest.TestCase):
    def test_real_nonzero_command_stops_and_records_exit(self):
        checks = check.Checks(self.root)
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(GateFailure, 'deliberate failed'):
            checks.command('deliberate', [sys.executable, '-c', 'raise SystemExit(3)'])
        self.assertEqual(checks.results[0]['exit_code'], 3)
        self.assertTrue((checks.evidence / 'deliberate.log').is_file())

    def test_real_timeout_fails_and_keeps_log(self):
        checks = check.Checks(self.root)
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(GateFailure):
            checks.command('deadline', [sys.executable, '-c', 'import time; time.sleep(10)'], timeout=0.05)
        self.assertEqual(checks.results[0]['exit_code'], 124)

    def test_missing_migrations_cannot_be_a_successful_static_gate(self):
        checks = check.Checks(self.root)
        with self.assertRaisesRegex(GateFailure, 'Missing real Prisma migrations'):
            checks.run(static=True)

    def test_external_or_development_database_stops_before_app_commands(self):
        shutil.copytree(SOURCE / 'services/api/prisma/migrations', self.root / 'services/api/prisma/migrations')
        for value in ['postgresql://remote.example.test/ustadesk_test', 'postgresql://localhost/ustadesk_dev', '']:
            checks = check.Checks(self.root)
            checks.env['TEST_DATABASE_URL'] = value
            calls = []
            checks.command = lambda name, *args, **kwargs: calls.append(name)  # Isolate process boundary only.
            with mock.patch.object(check, 'assert_project'), self.subTest(url=value), self.assertRaisesRegex(GateFailure, 'Dedicated loopback'):
                checks.run()
            self.assertEqual(calls, ['quality-tests'])

    def test_failed_static_check_saves_false_result_and_error_exit(self):
        checks = check.Checks(self.root)
        with mock.patch.object(check, 'Checks', return_value=checks), mock.patch.object(sys, 'argv', ['check.py', '--static']), \
                contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(check.main(), 2)
        result = json.loads((checks.evidence / 'result.json').read_text())
        self.assertFalse(result['passed'])
        self.assertEqual(result['scope'], 'static')

    def test_all_legacy_baseline_suites_and_counts_required(self):
        rows = []
        for stage, minimum in enumerate([4, 12, 10, 14, 10, 16, 10, 12, 12], 1):
            rows.append({'name':f'/repo/tests/acceptance/stage-{stage:02}.test.js', 'assertionResults':[{'status':'passed'}] * minimum})
            for task in range(1, 5):
                rows.append({'name':f'/repo/tests/tasks/task-{stage:02}-{task:02}.test.js', 'assertionResults':[{'status':'passed'}] * 4})
        path = self.root / '.local/report.json'
        atomic(path, {'testResults': rows})
        assert_baseline_suites(path)
        atomic(path, {'testResults': rows[:-1]})
        with self.assertRaisesRegex(GateFailure, 'Missing/too few'):
            assert_baseline_suites(path)
        rows[-1]['assertionResults'].pop()
        atomic(path, {'testResults': rows})
        with self.assertRaisesRegex(GateFailure, 'Missing/too few'):
            assert_baseline_suites(path)

    def test_todo_or_pending_actual_assertions_rejected(self):
        path = self.root / '.local/report.json'
        for field in ['numTodoTests', 'numFailedTestSuites']:
            atomic(path, {'success': True, 'numTotalTests':1, 'numPassedTests':1, field:1,
                'testResults':[{'assertionResults':[{'status':'passed'}]}]})
            with self.subTest(field=field), self.assertRaises(GateFailure):
                assert_test_report(path, 1)
        atomic(path, {'success': True, 'numTotalTests':1, 'numPassedTests':1,
            'testResults':[{'assertionResults':[{'status':'pending'}]}]})
        with self.assertRaises(GateFailure):
            assert_test_report(path, 1)
