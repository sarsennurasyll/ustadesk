from pathlib import Path
import tempfile
import unittest
from common import atomic, GateFailure
from migrations import assert_safe_migrations
from reports import assert_test_report
from policy_fixture import SOURCE

class ReportGateTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ustadesk-report-test-',dir=SOURCE/'.local/tmp/quality-tests')
        self.path=Path(self.temp.name)/'report.json'
    def tearDown(self):
        self.temp.cleanup()
    def report(self,**kwargs):
        data={'success':True,'numTotalTests':1,'numPassedTests':1,'numFailedTests':0,'numPendingTests':0,
              'testResults':[{'assertionResults':[{'status':'passed'}]}]}
        data.update(kwargs)
        atomic(self.path,data)
    def test_destructive_migrations_rejected(self):
        path=self.path.with_suffix('.sql')
        for sql in ['DROP TABLE users;', 'TRUNCATE users;', 'DELETE FROM users;', 'ALTER TABLE users DROP COLUMN name;']:
            path.write_text(sql)
            with self.assertRaises(GateFailure):
                assert_safe_migrations([path])
        path.write_text('-- Do not DROP data\nCREATE TABLE sample (id integer); ALTER TABLE sample ADD COLUMN name text;')
        assert_safe_migrations([path])

    def test_real_assertion_report_accepted(self):
        self.report()
        self.assertEqual(assert_test_report(self.path,1),1)
    def test_no_tests_rejected(self):
        self.report(numTotalTests=0,numPassedTests=0,testResults=[])
        with self.assertRaises(GateFailure):
            assert_test_report(self.path,1)
    def test_skipped_tests_rejected(self):
        self.report(numPendingTests=1)
        with self.assertRaises(GateFailure):
            assert_test_report(self.path,1)
    def test_failed_assertion_rejected_even_if_success_flag_true(self):
        self.report(testResults=[{'assertionResults':[{'status':'failed'}]}])
        with self.assertRaises(GateFailure):
            assert_test_report(self.path,1)
    def test_minimum_count_enforced(self):
        self.report()
        with self.assertRaises(GateFailure):
            assert_test_report(self.path,8)
