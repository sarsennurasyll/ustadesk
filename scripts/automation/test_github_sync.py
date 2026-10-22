"""Real local commits + bare mock remotes; never invokes GitHub or a model."""
import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock
import uuid
from github_sync import GitHubSync, SyncError, BRANCH, REF, URL
from runner import read_json
import test_runner as runner_tests
from test_runner import FakePipeline

SOURCE=Path(__file__).resolve().parents[2]


class InjectedCrash(RuntimeError):
    pass


class LocalSync(GitHubSync):
    def __init__(self,root,remote,**kwargs):
        super().__init__(root,root/'.codex-progress/runs'/('mock-'+uuid.uuid4().hex)/'github',**kwargs)
        self.remote=str(remote.resolve())
        self.authenticated=True
        self.crash_at=None
        self.push_tries=1
    def auth(self):
        if not self.authenticated:
            raise SyncError('Mock: authentication missing; no network request made')
    def validate_urls(self,urls,push_urls):
        if urls != [self.remote] or push_urls != [self.remote]:
            raise SyncError('Mock origin mismatch')
    def gitleaks(self,directory,report):
        # Only the external tool is mocked. Built-in path/content/history scans run.
        return None
    def fault(self,point):
        if point == self.crash_at:
            self.crash_at=None
            raise InjectedCrash(point)


class GitHubTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='github-mock-',dir=SOURCE/'.codex-progress/automation-tests')
        self.base=Path(self.temp.name).resolve()
        self.root=self.base/'working'
        self.remote=self.base/'remote.git'
        self.root.mkdir()
        self.git_global(['init','--bare','-q',str(self.remote)])
        self.git_global(['init','-q','-b',BRANCH,str(self.root)])
        self.git('config','user.name','UstaDesk automation test')
        self.git('config','user.email','automation@example.test')
        self.git('remote','add','origin',str(self.remote))
        (self.root/'.gitignore').write_text('.codex-progress/github/\n.codex-progress/runs/\n.env\n')
        (self.root/'.codex-progress').mkdir()
        (self.root/'.codex-progress/gitleaks.toml').write_text('[extend]\nuseDefault = true\n')
        (self.root/'README.md').write_text('Synthetic local application source\n')
        self.stage={'id':'01','title':'Архитектура и настройка проекта'}
        self.sync=LocalSync(self.root,self.remote)
    def tearDown(self): self.temp.cleanup()
    def git_global(self,args,**kwargs):
        return subprocess.run(['git',*args],check=True,capture_output=True,**kwargs).stdout
    def git(self,*args,check=True):
        result=subprocess.run(['git',*args],cwd=self.root,capture_output=True)
        if check and result.returncode: raise RuntimeError(result.stderr.decode())
        return result.stdout.decode().strip()
    def publish(self,sync=None,snapshot=None):
        sync=sync or self.sync
        return sync.synchronize(self.stage,'saved-verification-evidence',snapshot or sync.snapshot())
    def remote_head(self):
        return self.git_global(['--git-dir',str(self.remote),'rev-parse',REF]).decode().strip()
    def count(self): return int(self.git('rev-list','--count','HEAD'))
    def reject_push(self):
        path=self.remote/'hooks/pre-receive'
        path.write_text('#!/bin/sh\nexit 1\n')
        path.chmod(0o755)
        return path
    def test_commit_push_and_exact_remote_confirmation(self):
        result=self.publish()
        self.assertEqual(result['commit'],self.remote_head())
        self.assertEqual(self.count(),1)
        self.assertEqual('chore(project): архитектура и настройка проекта',self.git('log','-1','--format=%s'))
        self.assertIn('UstaDesk-Transaction:',self.git('log','-1','--format=%B'))
        self.assertEqual(self.git('diff','--cached','--name-only'),'')
        self.assertEqual(self.git('status','--porcelain'),'')
        tx=self.sync.journal('01')
        self.assertTrue(tx['remote_confirmed'])
    def test_push_failure_retains_commit_then_retries_without_duplicate(self):
        hook=self.reject_push()
        snapshot=self.sync.snapshot()
        with self.assertRaises(SyncError): self.publish(snapshot=snapshot)
        sha=self.git('rev-parse','HEAD')
        self.assertEqual(self.count(),1)
        hook.unlink() # Only test-owned mock hook.
        result=self.publish(LocalSync(self.root,self.remote),snapshot)
        self.assertEqual(result['commit'],sha)
        self.assertEqual(self.remote_head(),sha)
        self.assertEqual(self.count(),1)
    def test_crash_between_commit_and_journal_recovers_existing_commit(self):
        self.sync.crash_at='after_commit'
        snapshot=self.sync.snapshot()
        with self.assertRaises(InjectedCrash): self.publish(snapshot=snapshot)
        self.assertIsNone(self.sync.journal('01')['commit'])
        sha=self.git('rev-parse','HEAD')
        result=self.publish(LocalSync(self.root,self.remote),snapshot)
        self.assertEqual(result['commit'],sha)
        self.assertEqual(self.count(),1)
    def test_crash_after_push_before_confirmation_does_not_duplicate(self):
        self.sync.crash_at='after_push'
        snapshot=self.sync.snapshot()
        with self.assertRaises(InjectedCrash): self.publish(snapshot=snapshot)
        sha=self.remote_head()
        result=self.publish(LocalSync(self.root,self.remote),snapshot)
        self.assertEqual(result['commit'],sha)
        self.assertEqual(self.count(),1)
    def test_crash_after_remote_check_before_receipt_recovers(self):
        self.sync.crash_at='after_remote_confirmation'
        snapshot=self.sync.snapshot()
        with self.assertRaises(InjectedCrash): self.publish(snapshot=snapshot)
        self.assertFalse(self.sync.journal('01')['remote_confirmed'])
        self.publish(LocalSync(self.root,self.remote),snapshot)
        self.assertEqual(self.count(),1)
    def test_crash_after_intent_before_commit_recovers(self):
        self.sync.crash_at='after_intent'
        snapshot=self.sync.snapshot()
        with self.assertRaises(InjectedCrash): self.publish(snapshot=snapshot)
        self.assertIsNone(self.sync.head())
        self.publish(LocalSync(self.root,self.remote),snapshot)
        self.assertEqual(self.count(),1)
    def test_remote_divergence_preserves_local_commit_and_never_merges(self):
        self.publish()
        clone=self.base/'other'
        self.git_global(['clone','-q','-b',BRANCH,str(self.remote),str(clone)])
        self.git_global(['-C',str(clone),'config','user.name','Other test'])
        self.git_global(['-C',str(clone),'config','user.email','other@example.test'])
        (clone/'other.md').write_text('Concurrent change\n')
        self.git_global(['-C',str(clone),'add','.'])
        self.git_global(['-C',str(clone),'commit','-q','-m','concurrent remote commit'])
        self.git_global(['-C',str(clone),'push','-q','origin',REF])
        remote_before=self.remote_head()
        self.stage={'id':'02','title':'Авторизация'}
        (self.root/'feature.js').write_text('export const added = true;\n')
        with self.assertRaisesRegex(SyncError,'diverged'):
            self.publish()
        self.assertEqual(self.count(),2)
        self.assertEqual(self.remote_head(),remote_before)
        self.assertEqual(len(self.git('show','-s','--format=%P','HEAD').split()),1)
    def test_unmerged_index_is_rejected_without_deleting_files(self):
        self.publish()
        self.git('checkout','-q','-b','conflict-side')
        (self.root/'README.md').write_text('side\n')
        self.git('add','README.md'); self.git('commit','-q','-m','side')
        self.git('checkout','-q',BRANCH)
        (self.root/'README.md').write_text('main side\n')
        self.git('add','README.md'); self.git('commit','-q','-m','local')
        self.git('merge','conflict-side',check=False)
        before=(self.root/'README.md').read_bytes()
        with self.assertRaisesRegex(SyncError,'conflict'):
            self.sync.clean_operations()
        self.assertEqual((self.root/'README.md').read_bytes(),before)
    def test_missing_auth_never_commits_or_pushes(self):
        self.sync.authenticated=False
        with self.assertRaisesRegex(SyncError,'authentication'):
            self.publish()
        self.assertIsNone(self.sync.head())
    def test_production_auth_missing_cli_has_setup_commands(self):
        production=GitHubSync(self.root,self.root/'.codex-progress/runs/auth-test')
        with mock.patch('github_sync.shutil.which',return_value=None):
            with self.assertRaisesRegex(SyncError,'brew install gh gitleaks'):
                production.auth()
    def test_main_master_and_detached_head_are_forbidden(self):
        for branch in ['main','master']:
            self.git('symbolic-ref','HEAD','refs/heads/'+branch)
            with self.assertRaisesRegex(SyncError,'ONLY'):
                self.publish()
            self.assertIsNone(self.sync.head())
        self.git('symbolic-ref','HEAD',REF)
        self.publish()
        self.git('checkout','--detach','-q','HEAD')
        with self.assertRaises(SyncError): self.publish()
    def test_existing_staged_changes_preserved_and_rejected(self):
        self.git('add','README.md')
        before=self.git('write-tree')
        with self.assertRaisesRegex(SyncError,'User-staged'):
            self.publish()
        self.assertEqual(self.git('write-tree'),before)
        self.assertIsNone(self.sync.head())
    def test_source_changed_after_verification_not_published(self):
        snapshot=self.sync.snapshot()
        (self.root/'README.md').write_text('changed after verification\n')
        with self.assertRaisesRegex(SyncError,'changed'):
            self.publish(snapshot=snapshot)
        self.assertIsNone(self.sync.head())
    def test_env_and_database_artifacts_rejected_even_if_tracked(self):
        for relative in ['.env','local.sqlite','customers.csv','backup.dump','build/app.js']:
            with self.assertRaises(SyncError): self.sync.scan_content(relative,b'synthetic')
    def test_literal_secrets_runtime_keys_and_pii_rejected(self):
        values=[('settings.js',('const '+('pass'+'word')+' = '+repr('Production'+'Credential9')+';').encode()),
                ('settings.js',('export const key = '+repr('gh'+'p_'+'a'*30)+';').encode()),
                ('customers.json',json.dumps({'phone':'+'+'77012345678'}).encode())]
        for path,data in values:
            with self.subTest(path=path):
                with self.assertRaises(SyncError): self.sync.scan_content(path,data)
        secret=uuid.uuid4().hex*2
        (self.root/'.codex-progress/runtime.env').write_text(('JWT_ACCESS_'+'SECRET')+'='+secret+'\n')
        with self.assertRaisesRegex(SyncError,'runtime secret'):
            self.sync.scan_content('source.js',('export const x = '+repr(secret)).encode())
    def test_secret_removed_in_latest_tree_still_blocks_unpublished_history(self):
        path=self.root/'source.js'
        path.write_text('const '+('pass'+'word')+' = '+repr('Production'+'Credential9')+';')
        self.git('add','.'); self.git('commit','-q','-m','unsafe ancestor')
        path.write_text('export const safe = true;\n')
        self.git('add','.'); self.git('commit','-q','-m','removed secret')
        with self.assertRaisesRegex(SyncError,'credential'):
            self.publish()
        self.assertEqual(self.git('ls-remote','--refs','origin',REF),'')
    def test_mismatched_remote_and_pushurl_rejected(self):
        production=GitHubSync(self.root,self.root/'.codex-progress/runs/config-test')
        with self.assertRaises(SyncError): production.validate_remote()
        self.git('remote','set-url','--push','origin',str(self.base/'unexpected.git'))
        with self.assertRaises(SyncError): self.sync.validate_remote()
    def test_user_index_changed_during_commit_gap_is_preserved(self):
        self.sync.crash_at='after_intent'
        snapshot=self.sync.snapshot()
        with self.assertRaises(InjectedCrash): self.publish(snapshot=snapshot)
        self.git('add','README.md')
        staged=self.git('write-tree')
        with self.assertRaisesRegex(SyncError,'User index changed'):
            self.publish(LocalSync(self.root,self.remote),snapshot)
        self.assertIsNone(self.sync.head())
        self.assertEqual(self.git('write-tree'),staged)

    def test_uncommitted_intent_can_be_reverified_without_losing_files(self):
        self.sync.crash_at='after_intent'
        snapshot=self.sync.snapshot()
        with self.assertRaises(InjectedCrash): self.publish(snapshot=snapshot)
        (self.root/'README.md').write_text('Reviewed correction before first commit\n')
        self.assertTrue(self.sync.reverify_if_uncommitted('01',snapshot))
        self.assertIsNone(self.sync.journal('01'))
        self.assertEqual(len(list((self.sync.state_dir/'superseded').glob('*.json'))),1)
        self.publish(snapshot=self.sync.snapshot())
        self.assertEqual(self.count(),1)
        self.assertIn('Reviewed correction',(self.root/'README.md').read_text())

    def test_preflight_auth_is_not_repeated_before_local_commit(self):
        self.sync.check(prepare=True)
        self.sync.auth=mock.Mock(side_effect=AssertionError('No network auth recheck before commit'))
        self.publish()
        self.assertEqual(self.count(),1)
    def test_scanner_ignores_allow_comments_and_redacts_saved_report(self):
        production=GitHubSync(self.root,self.root/'.codex-progress/runs/scanner-test')
        report=self.root/'.codex-progress/report-test.json'
        calls=[]
        def fake(args,**kwargs):
            calls.append(args)
            report.write_text(json.dumps([{'RuleID':'synthetic','File':'source.js','StartLine':1,'Secret':'synthetic-sensitive-value','Match':'do not keep'}]))
            return (0,b'')
        production.run=fake
        production.gitleaks(self.root,report)
        self.assertIn('--ignore-gitleaks-allow',calls[0])
        self.assertIn('--gitleaks-ignore-path',calls[0])
        self.assertNotIn('synthetic-sensitive-value',report.read_text())
        self.assertNotIn('do not keep',report.read_text())

    def test_branch_move_after_commit_is_not_recommitted(self):
        self.sync.crash_at='after_commit'
        snapshot=self.sync.snapshot()
        with self.assertRaises(InjectedCrash): self.publish(snapshot=snapshot)
        self.git('read-tree','HEAD')
        (self.root/'manual.txt').write_text('User change\n')
        self.git('add','manual.txt');self.git('commit','-q','-m','manual change')
        with self.assertRaisesRegex(SyncError,'Branch changed'):
            self.publish(LocalSync(self.root,self.remote),snapshot)
        self.assertEqual(self.count(),2)
    def test_no_force_no_main_no_tags_in_push_arguments(self):
        calls=[]
        original=self.sync.run
        def record(args,**kwargs):
            calls.append(args)
            return original(args,**kwargs)
        self.sync.run=record
        self.publish()
        pushes=[args for args in calls if args[:2]==['git','push']]
        self.assertEqual(len(pushes),1)
        self.assertTrue(pushes[0][-1].endswith(':'+REF))
        self.assertNotIn('--force',pushes[0])
        self.assertNotIn('--mirror',pushes[0])
        self.assertNotIn('--all',pushes[0])


# Keep runner tests unchanged in intent; inject only a local publication adapter.
class PublicationPipelineTests(unittest.TestCase):
    def setUp(self):
        runner_tests.PipelineTests.setUp(self)
        self.remote=self.root.parent/(self.root.name+'-remote.git')
        subprocess.run(['git','init','--bare','-q',str(self.remote)],check=True)
        subprocess.run(['git','-C',str(self.root),'config','user.name','Automation test'],check=True)
        subprocess.run(['git','-C',str(self.root),'config','user.email','automation@example.test'],check=True)
        subprocess.run(['git','-C',str(self.root),'remote','add','origin',str(self.remote)],check=True)
    def tearDown(self):
        import shutil
        shutil.rmtree(self.remote)
        runner_tests.PipelineTests.tearDown(self)
    def execute(self,pipeline):
        return runner_tests.PipelineTests.execute(self,pipeline)
    def local_pipeline(self,**kwargs):
        pipeline=FakePipeline(self.root,self.stages,**kwargs)
        pipeline.make_github=lambda: LocalSync(self.root,self.remote)
        return pipeline
    def test_runner_failed_tests_never_commit_or_push(self):
        pipeline=self.local_pipeline(verification=[False,False])
        self.assertEqual(self.execute(pipeline),1)
        self.assertEqual(subprocess.run(['git','-C',str(self.root),'rev-parse','--verify','HEAD'],capture_output=True).returncode,128)
    def test_runner_push_failure_resumes_before_development_without_duplicate_commit(self):
        hook=self.remote/'hooks/pre-receive'
        hook.write_text('#!/bin/sh\nexit 1\n');hook.chmod(0o755)
        first=self.local_pipeline()
        self.assertEqual(self.execute(first),1)
        self.assertEqual(first.exec_count,1)
        state=read_json(self.root/'.codex-progress/stages/01.json')
        self.assertEqual(state['status'],'sync_pending')
        self.assertEqual(read_json(self.root/'.codex-progress/stages/02.json')['status'] if (self.root/'.codex-progress/stages/02.json').exists() else 'pending','pending')
        before=subprocess.run(['git','-C',str(self.root),'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
        hook.unlink()
        second=self.local_pipeline(stop_at=1)
        self.assertEqual(self.execute(second),130)
        self.assertEqual(read_json(self.root/'.codex-progress/stages/01.json')['status'],'completed')
        after=subprocess.run(['git','-C',str(self.root),'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
        self.assertEqual(before,after)
        self.assertNotIn('exec-01',second.calls)
        self.assertIn('exec-02',second.calls)
