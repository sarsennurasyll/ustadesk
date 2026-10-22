"""Reverification-only recovery: mocked process boundaries, real durable files."""
import contextlib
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
