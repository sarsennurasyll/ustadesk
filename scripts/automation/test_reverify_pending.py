"""Reverification-only recovery: mocked process boundaries, real durable files."""
import contextlib
import hashlib
import io
from pathlib import Path
import unittest
from unittest import mock
import runner
import tasks
from github_sync import GitHubSync
import reverify_pending
import test_runner as legacy


class ReverifyPendingTests(unittest.TestCase):
    setUp = legacy.PipelineTests.setUp
    tearDown = legacy.PipelineTests.tearDown

    def pipeline(self):
        p = tasks.TaskPipeline(self.root, tasks.tasks_for(self.root))
        for identifier, sha in [('01-01', 'a' * 40), ('01-02', 'b' * 40)]:
            runner.atomic(runner.state_path(self.root, identifier), {
                'stage': identifier, 'status': 'completed', 'attempts_total': 1, 'history': [],
                'github': {'commit': sha, 'branch': 'codex/ustadesk-development', 'remote_confirmed': True}})
        evidence = self.root / '.codex-progress/runs/original-01-03'
        evidence.mkdir(exist_ok=True)
        runner.atomic(evidence / 'report.json', {'task': '01-03', 'status': 'completed'})
        runner.atomic(evidence / 'exit.json', {'codex_exit': 0})
        runner.atomic(runner.state_path(self.root, '01-03'), {
            'stage': '01-03', 'status': 'sync_pending', 'attempts_total': 1, 'history': [],
            'evidence': str(evidence.relative_to(self.root)), 'verified_snapshot': 'original-snapshot'})
        (self.root / '.codex-progress/runtime.env').write_text('TEST_DATABASE_URL=postgresql://127.0.0.1/ustadesk_test\n')
        (self.root / '.codex-progress/LATEST').write_text('previous-run\n')
        repo = mock.Mock(spec=GitHubSync)
        repo.journal.return_value = None
        repo.head.return_value = 'b' * 40
        repo.resolve_completed_commit.side_effect = lambda identifier, receipt: receipt.get('commit')
        repo.snapshot.return_value = 'new-snapshot'
        repo.reverify_if_uncommitted.return_value = False
        repo.synchronize.side_effect = AssertionError('Publication forbidden in reverify command')
        p.make_github = mock.Mock(return_value=repo)
        p.validate_completion = mock.Mock(return_value=True)
        p.sandbox_preflight = mock.Mock(return_value=0)
        p.verify = mock.Mock(return_value=True)
        p.execute = mock.Mock(side_effect=AssertionError('Development forbidden'))
        p.exec_args = mock.Mock(side_effect=AssertionError('Model forbidden'))
        p.github = repo
        return p, repo

    def call(self, pipeline):
        with mock.patch.object(reverify_pending, 'capture', return_value='--permission-profile <NAME>'), \
             contextlib.redirect_stdout(io.StringIO()):
            return reverify_pending.reverify_pending(pipeline, '01-03')

    def state_bytes(self):
        return runner.state_path(self.root, '01-03').read_bytes()

    def test_recheck_gates_refreshes_snapshot_without_model_commit_push_or_attempt(self):
        p, repo = self.pipeline()
        original = (self.root / '.codex-progress/runs/original-01-03/report.json').read_bytes()
        self.assertEqual(self.call(p), 0)
        state = runner.state_for(self.root, '01-03')
        self.assertEqual(state['status'], 'sync_pending')
        self.assertEqual(state['verified_snapshot'], 'new-snapshot')
        self.assertEqual(state['attempts_total'], 1)
        self.assertEqual(p.validate_completion.call_count, 2)
        self.assertEqual(p.sandbox_style, 'permission-profile')
        p.verify.assert_called_once()
        p.exec_args.assert_not_called()
        repo.synchronize.assert_not_called()
        self.assertEqual((self.root / '.codex-progress/LATEST').read_text(), 'previous-run\n')
        self.assertEqual((self.root / '.codex-progress/runs/original-01-03/report.json').read_bytes(), original)
        self.assertFalse((self.root / '.codex-progress/github/01-03.json').exists())

    def test_default_resume_preserves_pending_task_if_maintenance_changed_source(self):
        p, repo = self.pipeline()
        before = self.state_bytes()
        with self.assertRaisesRegex(RuntimeError, 'reverify_pending.py --task 01-03'):
            runner.Pipeline.resume_publications(p)
        self.assertEqual(self.state_bytes(), before)
        p.exec_args.assert_not_called()
        p.verify.assert_not_called()
        repo.synchronize.assert_not_called()
        repo.reverify_if_uncommitted.assert_not_called()

    def test_failed_gate_or_source_change_never_refreshes_pending_snapshot(self):
        for kind in ['gate', 'snapshot', 'sandbox', 'original-evidence']:
            with self.subTest(kind=kind):
                p, repo = self.pipeline()
                before = self.state_bytes()
                if kind == 'gate': p.verify.return_value = False
                if kind == 'snapshot': repo.snapshot.side_effect = ['before', 'after']
                if kind == 'sandbox': p.sandbox_preflight.return_value = 71
                if kind == 'original-evidence': p.validate_completion.return_value = False
                self.assertEqual(self.call(p), 2)
                self.assertEqual(self.state_bytes(), before)
                repo.synchronize.assert_not_called()
                self.assertTrue(p.lock.closed)

    def test_existing_journal_or_unrecorded_head_is_never_replaced(self):
        for kind in ['journal', 'head']:
            with self.subTest(kind=kind):
                p, repo = self.pipeline()
                before = self.state_bytes()
                if kind == 'journal': repo.journal.return_value = {'commit': 'c' * 40}
                else: repo.head.return_value = 'c' * 40
                self.assertEqual(self.call(p), 2)
                self.assertEqual(self.state_bytes(), before)
                p.verify.assert_not_called()
                repo.synchronize.assert_not_called()

    def test_reverified_pending_task_resumes_publication_without_redevelopment(self):
        p, repo = self.pipeline()
        self.assertEqual(self.call(p), 0)
        repo.synchronize.side_effect = None
        repo.synchronize.return_value = {'commit': 'c' * 40, 'branch': 'codex/ustadesk-development', 'remote_confirmed': True}
        with contextlib.redirect_stdout(io.StringIO()):
            runner.Pipeline.resume_publications(p)
        self.assertEqual(runner.state_for(self.root, '01-03')['status'], 'completed')
        self.assertEqual(runner.state_for(self.root, '01-04')['status'], 'pending')
        p.exec_args.assert_not_called()
        self.assertEqual(p.verify.call_count, 1)
        repo.synchronize.assert_called_once()

    def blocked_pipeline(self):
        p, repo = self.pipeline()
        state = runner.state_for(self.root, '01-03')
        state.update(status='blocked', verified_snapshot=None)
        runner.atomic(runner.state_path(self.root, '01-03'), state)
        report = {'stage': '01', 'task': '01-03', 'status': 'blocked', 'summary': 'Verifier defect',
                  'changed_files': [], 'checks': ['Original checks'], 'limitations': ['Gate blocked'], 'next_steps': []}
        runner.atomic(self.root/state['evidence']/'report.json', report)
        def gates(identifier, attempt):
            runner.atomic(attempt/'verification/result.json', {'stage': identifier, 'passed': True})
            return True
        p.verify.side_effect = gates
        return p, repo

    def assert_saved_recovery(self, pipeline, state=None):
        # Other suites verify cumulative artifact/report gates; isolate only the
        # real recovery binding checks here, rather than mocking saved_completion.
        with mock.patch.object(tasks, 'assert_artifacts'), mock.patch.object(tasks, 'assert_task_reports'), \
             mock.patch('verify.assert_test_report'):
            return tasks.TaskPipeline.saved_completion(pipeline, pipeline.task_map['01-03'],
                state if state is not None else runner.state_for(self.root, '01-03'))

    def test_blocked_recovery_preserves_original_report_and_binds_actual_new_gates(self):
        p, repo = self.blocked_pipeline()
        old_state = runner.state_for(self.root, '01-03')
        original = (self.root/old_state['evidence']/'report.json').read_bytes()
        self.assertEqual(self.call(p), 0)
        state = runner.state_for(self.root, '01-03')
        evidence = self.root/state['evidence']
        self.assertEqual(state['status'], 'sync_pending')
        self.assertEqual(state['attempts_total'], 1)
        self.assertEqual((evidence/'report.json').read_bytes(), original)
        self.assertEqual(runner.read_json(evidence/'report.json')['status'], 'blocked')
        self.assertEqual(state['independent_recovery_sha256'], hashlib.sha256((evidence/'reverification.json').read_bytes()).hexdigest())
        self.assertTrue(self.assert_saved_recovery(p))
        repo.synchronize.assert_not_called()
        p.exec_args.assert_not_called()

    def test_blocked_report_alone_cannot_be_relabelled_success(self):
        p, repo = self.blocked_pipeline()
        with self.assertRaisesRegex(RuntimeError, 'independent recovery'):
            self.assert_saved_recovery(p)
        p.verify.assert_not_called()

    def test_failed_blocked_recheck_keeps_blocked_state_and_has_no_success_receipt(self):
        p, repo = self.blocked_pipeline()
        before = self.state_bytes()
        p.verify.side_effect = None
        p.verify.return_value = False
        self.assertEqual(self.call(p), 2)
        self.assertEqual(self.state_bytes(), before)
        self.assertFalse(list(p.directory.rglob('reverification.json')))
        repo.synchronize.assert_not_called()

    def test_recovery_receipt_and_its_bound_report_result_snapshot_cannot_be_tampered(self):
        for kind in ['receipt', 'report', 'result', 'snapshot', 'state-binding']:
            with self.subTest(kind=kind):
                p, repo = self.blocked_pipeline()
                self.assertEqual(self.call(p), 0)
                state = runner.state_for(self.root, '01-03')
                evidence = self.root/state['evidence']
                if kind == 'receipt':
                    receipt = runner.read_json(evidence/'reverification.json')
                    receipt['passed'] = False
                    runner.atomic(evidence/'reverification.json', receipt)
                elif kind == 'report':
                    report = runner.read_json(evidence/'report.json')
                    report['summary'] = 'Changed report'
                    runner.atomic(evidence/'report.json', report)
                elif kind == 'result':
                    runner.atomic(evidence/'verification/result.json', {'stage': '01-03', 'passed': False})
                elif kind == 'snapshot':
                    state['verified_snapshot'] = 'different-source'
                    runner.atomic(runner.state_path(self.root, '01-03'), state)
                else:
                    del state['independent_recovery_sha256']
                    runner.atomic(runner.state_path(self.root, '01-03'), state)
                with self.assertRaises(RuntimeError):
                    self.assert_saved_recovery(p)

    def test_blocked_recovery_requires_successful_original_cli_exit(self):
        p, repo = self.blocked_pipeline()
        before = self.state_bytes()
        state = runner.state_for(self.root, '01-03')
        runner.atomic(self.root/state['evidence']/'exit.json', {'codex_exit': 1})
        self.assertEqual(self.call(p), 2)
        self.assertEqual(self.state_bytes(), before)
        p.verify.assert_not_called()

    def test_genuine_blocked_recovery_resumes_publication_but_not_next_task(self):
        p, repo = self.blocked_pipeline()
        self.assertEqual(self.call(p), 0)
        # Run the real saved-evidence binding check on the publication path.
        p.validate_completion = lambda task, state: self.assert_saved_recovery(p)
        repo.synchronize.side_effect = None
        repo.synchronize.return_value = {'commit': 'c'*40, 'branch': 'codex/ustadesk-development', 'remote_confirmed': True}
        with contextlib.redirect_stdout(io.StringIO()):
            runner.Pipeline.resume_publications(p)
        self.assertEqual(runner.state_for(self.root, '01-03')['status'], 'completed')
        self.assertEqual(runner.state_for(self.root, '01-04')['status'], 'pending')
        self.assertEqual(p.verify.call_count, 1)
        p.exec_args.assert_not_called()

    def test_recovered_blocked_report_can_be_rechecked_again_after_maintenance(self):
        p, repo = self.blocked_pipeline()
        self.assertEqual(self.call(p), 0)
        first = runner.state_for(self.root, '01-03')
        old_receipt = (self.root/first['evidence']/'reverification.json').read_bytes()
        q = tasks.TaskPipeline(self.root, tasks.tasks_for(self.root))
        q.make_github = p.make_github
        q.sandbox_preflight = mock.Mock(return_value=0)
        q.verify = mock.Mock(side_effect=p.verify.side_effect)
        q.exec_args = mock.Mock(side_effect=AssertionError('Model forbidden'))
        q.validate_completion = lambda task, state: self.assert_saved_recovery(q, state)
        repo.snapshot.return_value = 'maintenance-snapshot'
        self.assertEqual(self.call(q), 0)
        state = runner.state_for(self.root, '01-03')
        self.assertEqual(state['status'], 'sync_pending')
        self.assertEqual(state['verified_snapshot'], 'maintenance-snapshot')
        self.assertEqual(state['attempts_total'], 1)
        self.assertNotEqual(state['independent_recovery_sha256'], first['independent_recovery_sha256'])
        self.assertEqual((self.root/first['evidence']/'reverification.json').read_bytes(), old_receipt)
        self.assertEqual(runner.read_json(self.root/state['evidence']/'report.json')['status'], 'blocked')
        self.assertTrue(self.assert_saved_recovery(q))
        q.exec_args.assert_not_called()
        repo.synchronize.assert_not_called()
