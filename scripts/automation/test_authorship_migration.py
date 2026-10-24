"""Real Git objects/local remotes; never invokes GitHub, a model or app development."""
import copy
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock
import uuid
import authorship_migration as migration
from github_sync import BRANCH, REF, REPOSITORY, SyncError
from runner import atomic, read_json, Pipeline
from test_github_sync import LocalSync, SOURCE


IDENTITY = dict(old_name='Automation test', old_email='old@example.test',
                new_name='Owner test', new_email='owner@example.test')


class AuthorshipTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='authorship-', dir=SOURCE/'.codex-progress/automation-tests')
        self.root = Path(self.temp.name).resolve()
        self.tmp = self.root/'.codex-progress/tmp'; self.tmp.mkdir(parents=True)
        self.remote = self.tmp/'remote.git'; self.candidate = self.tmp/'candidate'; self.package = self.tmp/'package'
        self.git('init', '-q', '-b', BRANCH)
        self.git('config', 'user.name', IDENTITY['old_name']); self.git('config', 'user.email', IDENTITY['old_email'])
        (self.root/'.gitignore').write_text('.codex-progress/tmp/\n.codex-progress/github/\n.codex-progress/tasks/\n.codex-progress/stages/\n.codex-progress/runs/\n.codex-progress/run.lock\n')
        (self.root/'README.md').write_text('Synthetic owner source\n')
        self.tasks = [{'id': '01-01'}, {'id': '01-02'}]
        atomic(self.root/'.codex-progress/tasks.json', {'version': 2, 'tasks': self.tasks})
        self.originals = []
        for task in self.tasks:
            identifier = task['id']; txid = uuid.uuid4().hex
            subject = 'feat(test): добавлена проверка ' + identifier
            base = self.head() if self.originals else None
            (self.root/'README.md').write_text('Synthetic owner source ' + identifier + '\n')
            self.git('add', '.'); self.git('commit', '-q', '-m', subject + f'\n\nUstaDesk-Stage: 01\nUstaDesk-Task: {identifier}\nUstaDesk-Transaction: {txid}\n')
            sha = self.head(); self.originals.append(sha)
            evidence = f'.codex-progress/runs/evidence-{identifier}'
            atomic(self.root/evidence/'report.json', {'stage': '01', 'task': identifier, 'status': 'completed'})
            atomic(self.root/evidence/'exit.json', {'codex_exit': 0})
            atomic(self.root/evidence/'verification/result.json', {'passed': True, 'stage': identifier})
            receipt = {'commit': sha, 'branch': BRANCH, 'remote_confirmed': True}
            atomic(self.root/f'.codex-progress/tasks/{identifier}.json', {'status': 'completed', 'evidence': evidence, 'github': receipt, 'history': []})
            atomic(self.root/f'.codex-progress/github/{identifier}.json', {
                'stage': identifier, 'task': identifier, 'parent_stage': '01', 'subject': subject,
                'status': 'pushed', 'id': txid, 'branch': BRANCH, 'repository': REPOSITORY,
                'commit': sha, 'base': base, 'tree': self.git('show', '-s', '--format=%T').strip(),
                'index_tree': self.git('hash-object', '-t', 'tree', '--stdin', input='').strip(),
                'evidence': evidence, 'remote_confirmed': True})
        # A real different developer must keep both identities intact.
        self.git('config', 'user.name', 'Other developer'); self.git('config', 'user.email', 'other@example.test')
        (self.root/'other.txt').write_text('Synthetic other developer source\n')
        self.git('add', '.'); self.git('commit', '-q', '-m', 'fix(test): исправлена отдельная функция')
        self.git('config', 'user.name', IDENTITY['new_name']); self.git('config', 'user.email', IDENTITY['new_email'])
        self.old_head = self.head()
        self.git('init', '--bare', '-q', str(self.remote)); self.git('remote', 'add', 'origin', str(self.remote)); self.git('push', '-q', 'origin', REF)
        self.git('clone', '--no-local', '-q', str(self.root), str(self.candidate))
        # Build actual identity-only commit objects; preserve all other raw bytes.
        self.mapping = {}
        for old in self.git('rev-list', '--reverse', self.old_head).splitlines():
            value = self.git('cat-file', 'commit', old)
            headers, message = value.split('\n\n', 1); lines = []
            for line in headers.splitlines():
                if line.startswith('parent '): line = 'parent ' + self.mapping[line.split()[1]]
                for role in ['author ', 'committer ']:
                    line = line.replace(role+'Automation test <old@example.test> ', role+'Owner test <owner@example.test> ', 1)
                lines.append(line)
            self.mapping[old] = self.git('hash-object', '-t', 'commit', '-w', '--stdin', repo=self.candidate, input='\n'.join(lines)+'\n\n'+message).strip()
        self.new_head = self.mapping[self.old_head]
        self.git('update-ref', REF, self.new_head, self.old_head, repo=self.candidate)
        self.sync = LocalSync(self.root, self.remote)
        self.original_bytes = {str(f.relative_to(self.root)): f.read_bytes() for folder in ['tasks', 'github', 'runs'] for f in (self.root/'.codex-progress'/folder).rglob('*.json')}

    def tearDown(self): self.temp.cleanup()

    def git(self, *args, repo=None, input=None):
        return subprocess.run(['git', '-C', str(repo or self.root), *args], input=input, check=True, text=True, capture_output=True).stdout

    def head(self): return self.git('rev-parse', 'HEAD').strip()

    def prepare(self): return migration.prepare(self.sync, self.candidate, self.package, IDENTITY)

    def rewritten(self):
        # Change refs ONLY in these owned mock repositories, never a GitHub push.
        self.git('fetch', '-q', str(self.candidate), REF, repo=self.remote)
        self.git('update-ref', REF, self.new_head, self.old_head, repo=self.remote)
        self.git('fetch', '-q', str(self.candidate), REF)
        self.git('update-ref', REF, self.new_head, self.old_head)

    def restore(self):
        self.git('update-ref', REF, self.old_head, self.new_head, repo=self.remote)
        self.git('update-ref', REF, self.old_head, self.new_head)

    def activate(self):
        self.prepare(); self.rewritten(); return migration.transition(self.sync, self.package, 'corrected')

    def receipts(self):
        for task in self.tasks:
            yield task, read_json(self.root/f'.codex-progress/tasks/{task["id"]}.json')['github']

    def unchanged(self):
        for rel, value in self.original_bytes.items(): self.assertEqual((self.root/rel).read_bytes(), value)

    def test_prepare_idempotent_and_never_activates_or_moves_heads(self):
        identifier = self.prepare(); self.assertEqual(identifier, self.prepare())
        self.assertIsNone(migration.load_active(self.sync))
        self.assertEqual(self.head(), self.old_head)
        self.assertEqual(self.sync.remote_tip(), self.old_head); self.unchanged()

    def test_other_developer_dates_messages_and_every_tree_preserved(self):
        self.prepare(); m = read_json(self.package/'manifest.json')
        self.assertEqual(migration.verify_graph(self.sync, LocalSync(self.candidate, self.remote), m), self.mapping)
        self.assertEqual(self.git('show', '-s', '--format=%an <%ae>', self.new_head, repo=self.candidate).strip(), 'Other developer <other@example.test>')
        for old, new in self.mapping.items():
            self.assertEqual(self.git('show', '-s', '--format=%T%n%aI%n%cI%n%B', old), self.git('show', '-s', '--format=%T%n%aI%n%cI%n%B', new, repo=self.candidate))

    def test_receipts_fail_without_activation_and_pass_with_unchanged_originals(self):
        self.prepare()
        for task, receipt in self.receipts(): self.assertTrue(self.sync.confirm_completed(task, receipt))
        self.rewritten()
        for task, receipt in self.receipts():
            with self.assertRaisesRegex(SyncError, 'no longer belongs'): self.sync.confirm_completed(task, receipt)
        migration.transition(self.sync, self.package, 'corrected')
        for task, receipt in self.receipts(): self.assertTrue(self.sync.confirm_completed(task, receipt))
        self.unchanged()

    def test_no_development_commit_or_push_when_resuming_confirmed_tasks(self):
        self.activate(); before = self.git('rev-list', '--count', REF)
        # Actual completion confirmation called by runner; forbidden work traps.
        for task, receipt in self.receipts():
            with mock.patch.object(self.sync, 'synchronize', side_effect=AssertionError('duplicate publication')):
                self.assertTrue(self.sync.confirm_completed(task, receipt))
        self.assertEqual(self.git('rev-list', '--count', REF), before); self.unchanged()

    def test_dirty_maintenance_handover_and_later_fast_forward_preserve_receipts(self):
        self.prepare()
        module = self.root/'scripts/automation/authorship_migration.py'
        module.parent.mkdir(parents=True)
        content = (SOURCE/'scripts/automation/authorship_migration.py').read_bytes()
        module.write_bytes(content)
        index_before = self.git('write-tree').strip()
        self.rewritten()  # compare-and-swap refs ONLY in this owned mock fixture
        self.assertEqual(module.read_bytes(), content)
        self.assertEqual(self.git('write-tree').strip(), index_before)
        self.assertEqual(self.git('show', '-s', '--format=%T', self.new_head).strip(), index_before)
        migration.transition(self.sync, self.package, 'corrected')
        for task, receipt in self.receipts(): self.assertTrue(self.sync.confirm_completed(task, receipt))
        # Ordinary, non-force forward commit/push exclusively to the fixture's bare remote.
        self.git('add', 'scripts/automation/authorship_migration.py')
        self.git('commit', '-q', '-m', 'ci(automation): добавлена проверяемая миграция авторства')
        maintenance = self.head()
        self.git('push', '-q', 'origin', REF)
        self.assertEqual(self.sync.remote_tip(), maintenance)
        self.assertEqual(self.git('show', '-s', '--format=%P', maintenance).strip(), self.new_head)
        self.assertEqual(self.git('show', '-s', '--format=%an <%ae>', maintenance).strip(), 'Owner test <owner@example.test>')
        self.assertEqual(self.git('rev-list', '--count', REF).strip(), '4')
        for task, receipt in self.receipts(): self.assertTrue(self.sync.confirm_completed(task, receipt))
        self.assertEqual(module.read_bytes(), content)
        self.unchanged()

    def test_activation_requires_both_local_and_remote_corrected_heads(self):
        self.prepare()
        with self.assertRaisesRegex(migration.MigrationError, 'local/remote history'):
            migration.transition(self.sync, self.package, 'corrected')
        self.assertFalse((migration.registry(self.root)/'active.json').exists())
        self.git('fetch', '-q', str(self.candidate), REF); self.git('update-ref', REF, self.new_head, self.old_head)
        with self.assertRaisesRegex(migration.MigrationError, 'local/remote history'):
            migration.transition(self.sync, self.package, 'corrected')

    def test_pending_unconfirmed_or_missing_state_refused(self):
        for value in ['sync_pending', 'running', 'blocked']:
            path = self.root/'.codex-progress/tasks/01-01.json'; state = read_json(path); state['status'] = value; atomic(path, state)
            with self.assertRaisesRegex(migration.MigrationError, 'completed'): self.prepare()
            path.write_bytes(self.original_bytes[str(path.relative_to(self.root))])
        path = self.root/'.codex-progress/github/01-01.json'; state = read_json(path); state['status'] = 'committed'; atomic(path, state)
        with self.assertRaisesRegex(migration.MigrationError, 'Pending'): self.prepare()

    def test_forged_message_date_tree_or_other_author_rejected(self):
        self.prepare(); att = migration.Attestation(self.sync, self.package)
        original = self.git('cat-file', 'commit', self.new_head, repo=self.candidate)
        author = next(line for line in original.splitlines() if line.startswith('author '))
        tree = next(line for line in original.splitlines() if line.startswith('tree '))
        empty_tree = self.git('hash-object', '-t', 'tree', '-w', '--stdin', repo=self.candidate, input='').strip()
        for before, after in [('отдельная', 'подменённая'), ('Other developer', 'Impersonated developer'),
                              ('committer Other', 'committer Wrong'),
                              (author, author.rsplit(' ', 2)[0]+' 1 +0000'), (tree, 'tree '+empty_tree)]:
            raw = original.replace(before, after)
            bad = self.git('hash-object', '-t', 'commit', '-w', '--stdin', repo=self.candidate, input=raw).strip()
            changed = copy.deepcopy(att.manifest); changed['commits'][-1]['new'] = bad; changed['new_head'] = bad
            with self.assertRaisesRegex(migration.MigrationError, 'more than'): migration.verify_graph(self.sync, LocalSync(self.candidate, self.remote), changed)

    def test_missing_mapping_duplicate_mapping_and_dirty_candidate_refused(self):
        self.prepare(); manifest = read_json(self.package/'manifest.json')
        for pairs in [manifest['commits'][1:], manifest['commits']+[manifest['commits'][0]]]:
            with self.assertRaisesRegex(migration.MigrationError, 'complete|bijective'):
                migration.verify_graph(self.sync, LocalSync(self.candidate, self.remote), {**manifest, 'commits': pairs})
        (self.candidate/'README.md').write_text('Unverified candidate modification\n')
        with self.assertRaisesRegex(migration.MigrationError, 'clean isolated clone'): self.prepare()

    def test_wrong_mode_after_activation_fails_before_publication(self):
        self.activate(); self.restore()
        task, receipt = next(self.receipts())
        with self.assertRaisesRegex(SyncError, 'local/remote history'): self.sync.confirm_completed(task, receipt)
        with self.assertRaisesRegex(SyncError, 'local/remote history'): self.sync.validate_authorship_migration()
        with mock.patch.object(self.sync, 'scan_tree', side_effect=AssertionError('publication reached')):
            with self.assertRaisesRegex(SyncError, 'local/remote history'):
                self.sync.publish({'commit': self.old_head})

    def test_evidence_tamper_before_activation_is_rejected(self):
        self.prepare(); self.rewritten()
        (self.root/'.codex-progress/runs/evidence-01-01/verification/result.json').write_text('{"passed":false}')
        with self.assertRaisesRegex(migration.MigrationError, 'evidence changed'): migration.transition(self.sync, self.package, 'corrected')

    def test_evidence_tamper_after_cached_activation_is_rejected(self):
        self.activate()
        task, receipt = next(self.receipts()); self.sync.confirm_completed(task, receipt)
        path = self.root/'.codex-progress/tasks/01-01.json'; path.write_bytes(path.read_bytes()+b' ')
        with self.assertRaisesRegex(SyncError, 'evidence changed'): self.sync.confirm_completed(task, receipt)

    def test_crash_each_transition_point_recovers_idempotently(self):
        self.prepare(); self.rewritten()
        for point in ['after_archive', 'after_package', 'after_pointer']:
            directory = migration.registry(self.root)
            if directory.exists(): shutil.rmtree(directory)  # owned temporary fixture only
            def fail(actual):
                if actual == point: raise InterruptedError('Synthetic interruption')
            with self.assertRaises(InterruptedError): migration.transition(self.sync, self.package, 'corrected', fault=fail)
            self.assertEqual((directory/'active.json').exists(), point == 'after_pointer')
            identifier = migration.transition(self.sync, self.package, 'corrected')
            self.assertEqual(read_json(migration.registry(self.root)/'active.json')['id'], identifier)
            for task, receipt in self.receipts(): self.assertTrue(self.sync.confirm_completed(task, receipt))
        self.unchanged()

    def test_rollback_requires_original_history_and_keeps_packages_archives(self):
        identifier = self.activate()
        with self.assertRaisesRegex(migration.MigrationError, 'local/remote history'):
            migration.transition(self.sync, self.package, 'original')
        self.restore(); migration.transition(self.sync, self.package, 'original')
        self.assertEqual(migration.load_active(self.sync)[1], 'original')
        for task, receipt in self.receipts(): self.assertTrue(self.sync.confirm_completed(task, receipt))
        self.assertEqual(self.git('rev-parse', 'refs/ustadesk-authorship-backup/'+identifier).strip(), self.old_head)
        self.assertTrue((migration.registry(self.root)/'packages'/identifier/'original.bundle').is_file()); self.unchanged()

    def test_wrong_receipt_and_wrong_branch_rejected(self):
        self.activate(); task, receipt = next(self.receipts())
        with self.assertRaisesRegex(SyncError, 'not bound'): self.sync.confirm_completed(task, {**receipt, 'extra': 'forged'})
        self.git('symbolic-ref', 'HEAD', 'refs/heads/main')
        with self.assertRaisesRegex(SyncError, 'ONLY'): self.sync.confirm_completed(task, receipt)

    def test_package_and_pointer_tampering_or_symlink_rejected(self):
        identifier = self.activate(); task, receipt = next(self.receipts())
        pointer = migration.registry(self.root)/'active.json'
        original = pointer.read_bytes(); pointer.write_text('{"version":1}')
        with self.assertRaises(SyncError): self.sync.confirm_completed(task, receipt)
        with self.assertRaises(migration.MigrationError): migration.transition(self.sync, self.package, 'corrected')
        pointer.write_bytes(original)
        manifest = migration.registry(self.root)/'packages'/identifier/'manifest.json'
        value = read_json(manifest); value['bindings'] = {}; atomic(manifest, value)
        with self.assertRaisesRegex(SyncError, 'changed|mismatch'): self.sync.confirm_completed(task, receipt)

    def test_omitted_binding_cannot_be_accepted_with_a_recomputed_package_id(self):
        self.prepare(); self.rewritten()
        value = read_json(self.package/'manifest.json'); value['bindings'].pop('.codex-progress/tasks/01-01.json'); atomic(self.package/'manifest.json', value)
        with self.assertRaisesRegex(migration.MigrationError, 'omits|forges'):
            migration.transition(self.sync, self.package, 'corrected')

    def test_migration_registry_is_protected_from_agent_mutations(self):
        self.activate()
        # Only this test's synthetic controls are created, never production controls.
        import runner
        for relative in runner.PROTECTED:
            path = self.root/relative
            if not path.exists(): path.parent.mkdir(parents=True, exist_ok=True); path.write_text('Synthetic control\n')
        (self.root/'PROGRESS.md').write_text('Synthetic progress\n')
        pipeline = Pipeline(self.root, []); before = pipeline.control_hashes()
        pointer = migration.registry(self.root)/'active.json'; pointer.write_bytes(pointer.read_bytes()+b' ')
        with self.assertRaisesRegex(RuntimeError, 'Protected'): pipeline.guard(before)

    def test_symlink_registry_and_changed_bundle_refused(self):
        self.prepare(); self.rewritten()
        bundle = self.package/'original.bundle'; bundle.write_bytes(bundle.read_bytes()+b'corrupt')
        with self.assertRaisesRegex(migration.MigrationError, 'evidence changed'): migration.transition(self.sync, self.package, 'corrected')
        directory = migration.registry(self.root); directory.parent.mkdir(parents=True, exist_ok=True)
        directory.symlink_to(self.tmp, target_is_directory=True)
        with self.assertRaisesRegex(migration.MigrationError, 'symlink'): migration.load_active(self.sync)

    def test_advisory_lock_excludes_an_active_runner(self):
        with migration.maintenance_lock(self.root):
            with self.assertRaisesRegex(migration.MigrationError, 'active'):
                with migration.maintenance_lock(self.root): pass


if __name__ == '__main__': unittest.main()
