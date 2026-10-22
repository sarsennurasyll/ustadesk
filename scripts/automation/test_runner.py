"""Automation-only tests: no real Codex/model, dependency install or Docker."""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import threading
import unittest
from unittest import mock
sys.path.insert(0,str(Path(__file__).resolve().parent))
import runner
import verify

SOURCE=Path(__file__).resolve().parents[2]


class FakeGitHub:
    def check(self,prepare=False): return {'authenticated':True}
    def snapshot(self): return 'simulated-verified-snapshot'
    def synchronize(self,stage,evidence,snapshot):
        return {'commit':stage['id']*20,'branch':'codex/ustadesk-development','remote_confirmed':True}
    def confirm_completed(self,stage,receipt): return True


class FakePipeline(runner.Pipeline):
    def __init__(self,*args, outcomes=None, verification=None, tamper=False, stop_at=None, **kwargs):
        super().__init__(*args,**kwargs)
        self.calls=[]
        self.outcomes=list(outcomes or [])
        self.verifications=list(verification or [])
        self.tamper=tamper
        self.stop_at=stop_at
        self.exec_count=0
    def make_github(self):
        return FakeGitHub()
    def validate_completion(self,stage,state):
        self.calls.append('recheck-'+stage['id'])
        return self.verifications.pop(0) if self.verifications else True
    def prepare_services(self):
        self.calls.append('services')
    def command(self,args,log_path,timeout,stdin=None,env=None):
        Path(log_path).write_text('fake log\n')
        if 'exec' in args:
            self.exec_count+=1
            prompt=Path(stdin).read_text()
            sid=self.current_stage
            self.calls.append('exec-'+sid)
            self.asserted_prompt=prompt
            if self.stop_at == self.exec_count:
                raise runner.Stopped()
            outcome=self.outcomes.pop(0) if self.outcomes else 'completed'
            if outcome=='transient':
                Path(log_path).write_text('temporary 503 connection reset\n')
                return 1
            if outcome=='auth':
                Path(log_path).write_text('401 unauthorized\n')
                return 1
            if self.tamper:
                (self.root/'AGENTS.md').write_text('weakened rules')
            report={'stage':sid,'status':outcome,'summary':'Fake test result','changed_files':[],
                    'checks':['simulation only'],'limitations':[],'next_steps':[]}
            runner.atomic(Path(log_path).parent/'report.json',report)
        elif 'verify.py' in ' '.join(args):
            sid=args[args.index('--stage')+1]
            self.calls.append('verify-'+sid)
            passed=self.verifications.pop(0) if self.verifications else True
            path=Path(args[args.index('--evidence')+1])
            runner.atomic(path/'result.json',{'stage':sid,'passed':passed})
            return 0 if passed else 1
        return 0


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ustadesk-automation-test-',dir=SOURCE/'.codex-progress/automation-tests')
        self.root=Path(self.temp.name).resolve()
        for relative in runner.PROTECTED:
            destination=self.root/relative
            destination.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(SOURCE/relative,destination)
        shutil.copyfile(SOURCE/'PROGRESS.md',self.root/'PROGRESS.md')
        from skills import MEMORY_FILES
        for relative in MEMORY_FILES:
            destination=self.root/relative
            destination.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(SOURCE/relative,destination)
        shutil.copytree(SOURCE/'scripts',self.root/'scripts',ignore=shutil.ignore_patterns('__pycache__'))
        (self.root/'.codex-progress/stages').mkdir()
        (self.root/'.codex-progress/runs').mkdir()
        subprocess.run(['git','init','-q',str(self.root)],check=True)
        self.stages=runner.stages_for(self.root)
    def tearDown(self):
        self.temp.cleanup()
    def execute(self,pipeline):
        checks=[{'check':'Codex flags','ok':True,'detail':'native'}]
        real_popen=subprocess.Popen
        def spawn(args,**kwargs):
            if args[0]=='caffeinate':
                return mock.Mock()
            return real_popen(args,**kwargs)
        with mock.patch.object(runner,'diagnostics',return_value=checks), mock.patch.object(runner.subprocess,'Popen',side_effect=spawn) as popen, contextlib.redirect_stdout(io.StringIO()):
            result=pipeline.execute()
            # The only Popen in FakePipeline is a mocked caffeinate.
            self.assertTrue(all(call.args[0][0] in ['caffeinate','git'] for call in popen.call_args_list))
            return result
    def test_nine_separate_ordered_calls(self):
        pipeline=FakePipeline(self.root,self.stages)
        self.assertEqual(self.execute(pipeline),0)
        calls=[c for c in pipeline.calls if c.startswith(('exec','verify'))]
        self.assertEqual(calls,[item for s in self.stages for item in ['exec-'+s['id'],'verify-'+s['id']]])
        self.assertTrue(all(runner.state_for(self.root,s['id'])['status']=='completed' for s in self.stages))
    def test_failed_tests_do_not_advance(self):
        pipeline=FakePipeline(self.root,self.stages,verification=[False,False])
        self.assertEqual(self.execute(pipeline),1)
        self.assertEqual([c for c in pipeline.calls if c.startswith('exec')],['exec-01','exec-01'])
        self.assertEqual(runner.state_for(self.root,'01')['status'],'failed')
        self.assertEqual(runner.state_for(self.root,'02')['status'],'pending')
    def test_repair_can_succeed(self):
        pipeline=FakePipeline(self.root,self.stages,verification=[False,True])
        self.assertEqual(self.execute(pipeline),0)
        self.assertEqual(pipeline.exec_count,10)
        self.assertIn('stage-01-attempt-1',(pipeline.directory/'stage-01-attempt-2/prompt.md').read_text())
    def test_auth_failure_no_retry(self):
        pipeline=FakePipeline(self.root,self.stages,outcomes=['auth'])
        self.assertEqual(self.execute(pipeline),1)
        self.assertEqual(pipeline.exec_count,1)
        self.assertEqual(runner.state_for(self.root,'01')['status'],'blocked')
    def test_blocked_report_no_advance(self):
        pipeline=FakePipeline(self.root,self.stages,outcomes=['blocked'])
        self.assertEqual(self.execute(pipeline),1)
        self.assertEqual(pipeline.exec_count,1)
    def test_incomplete_gets_one_repair(self):
        pipeline=FakePipeline(self.root,self.stages,outcomes=['incomplete','incomplete'])
        self.assertEqual(self.execute(pipeline),1)
        self.assertEqual(pipeline.exec_count,2)
    def test_transient_ceiling_three(self):
        pipeline=FakePipeline(self.root,self.stages,outcomes=['transient']*3)
        # Fast-forward only retry backoff; FakePipeline has no child waits.
        with mock.patch.object(runner.time,'monotonic',side_effect=iter(range(0,10000,100))):
            self.assertEqual(self.execute(pipeline),1)
        self.assertEqual(pipeline.exec_count,3)
    def test_resume_revalidates_completed_and_preserves_history(self):
        first=FakePipeline(self.root,self.stages,stop_at=2)
        self.assertEqual(self.execute(first),130)
        self.assertEqual(runner.state_for(self.root,'01')['status'],'completed')
        self.assertEqual(runner.state_for(self.root,'02')['status'],'interrupted')
        second=FakePipeline(self.root,self.stages)
        self.assertEqual(self.execute(second),0)
        self.assertNotIn('exec-01',second.calls)
        self.assertIn('recheck-01',second.calls)
        self.assertEqual(runner.state_for(self.root,'02')['attempts_total'],2)
        self.assertTrue((first.directory/'stage-02-attempt-1/prompt.md').exists())
    def test_resume_failure_blocks_before_next_stage(self):
        first=FakePipeline(self.root,self.stages,stop_at=2)
        self.execute(first)
        second=FakePipeline(self.root,self.stages,verification=[False])
        self.assertEqual(self.execute(second),1)
        self.assertEqual(second.exec_count,0)
        self.assertEqual(runner.state_for(self.root,'01')['status'],'blocked')
    def test_tampered_controls_stop_before_verification(self):
        pipeline=FakePipeline(self.root,self.stages,tamper=True)
        self.assertEqual(self.execute(pipeline),1)
        self.assertNotIn('verify-01',pipeline.calls)
    def test_second_instance_rejected_and_stop_run_specific(self):
        one=runner.Pipeline(self.root,self.stages)
        one.acquire()
        two=runner.Pipeline(self.root,self.stages)
        try:
            with self.assertRaisesRegex(RuntimeError,'Another'):
                two.acquire()
            with contextlib.redirect_stdout(io.StringIO()):
                runner.request_stop(self.root)
            self.assertTrue(one.stop_requested())
            self.assertFalse(two.stop_requested())
        finally:
            one.lock.close()
        self.assertFalse(runner.lock_info(self.root)[0])
    def test_dry_run_never_calls_codex_or_changes_state(self):
        before={str(p.relative_to(self.root)):p.read_bytes() for p in (self.root/'.codex-progress').rglob('*') if p.is_file()}
        with mock.patch.object(runner,'diagnostics',side_effect=AssertionError('not read-only')), mock.patch.object(runner.Pipeline,'execute',side_effect=AssertionError('development')), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(runner.main(['--root',str(self.root),'dry-run']),0)
        after={str(p.relative_to(self.root)):p.read_bytes() for p in (self.root/'.codex-progress').rglob('*') if p.is_file()}
        self.assertEqual(before,after)
    def test_preflight_failure_no_development(self):
        pipeline=FakePipeline(self.root,self.stages)
        with mock.patch.object(runner,'diagnostics',return_value=[{'check':'Docker','ok':False}]), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(pipeline.execute(),2)
        self.assertEqual(pipeline.exec_count,0)
        self.assertFalse(any((self.root/'.codex-progress/stages').glob('*.json')))
        self.assertTrue((pipeline.directory/'run-result.json').is_file())
    def test_corrupt_state_not_silently_reset(self):
        path=self.root/'.codex-progress/stages/01.json'
        path.write_text('broken')
        with self.assertRaises(ValueError):
            runner.state_for(self.root,'01')
        self.assertEqual(path.read_text(),'broken')
    def test_strict_structured_report(self):
        pipeline=runner.Pipeline(self.root,self.stages)
        path=self.root/'report.json'
        runner.atomic(path,{'status':'completed'})
        with self.assertRaises(ValueError):
            pipeline.validate_report(path,'01')
    def test_atomic_state_and_safe_paths(self):
        path=self.root/'state.json'
        runner.atomic(path,{'one':1})
        runner.atomic(path,{'two':2})
        self.assertEqual(runner.read_json(path),{'two':2})
        self.assertFalse(list(self.root.glob('*.tmp-*')))
        self.assertFalse(runner.inside(self.root,self.root/'../outside'))
    def test_cli_safety_flags(self):
        pipeline=runner.Pipeline(self.root,self.stages)
        args=pipeline.exec_args(self.root)
        self.assertIn('workspace-write',args)
        self.assertIn('never',args)
        self.assertIn('--ignore-user-config',args)
        self.assertIn('--no-daemon',args)
        self.assertNotIn('--add-dir',args)
        self.assertNotIn('--yolo',args)
        self.assertNotIn('--dangerously-bypass-approvals-and-sandbox',args)
        self.assertIn('sandbox_workspace_write.writable_roots=[]',args)
    def test_all_completed_rerun_only_checks_final_regression(self):
        first=FakePipeline(self.root,self.stages)
        self.assertEqual(self.execute(first),0)
        second=FakePipeline(self.root,self.stages)
        self.assertEqual(self.execute(second),0)
        self.assertEqual(second.exec_count,0)
        self.assertEqual([c for c in second.calls if c.startswith('verify')],['verify-09'])
    def test_saved_completion_requires_real_historical_test_reports(self):
        first=FakePipeline(self.root,self.stages)
        self.assertEqual(self.execute(first),0)
        stage=self.stages[0]
        state=runner.state_for(self.root,'01')
        evidence=self.root/state['evidence']
        for relative in stage['files']:
            path=self.root/relative
            if not path.exists():
                path.parent.mkdir(parents=True,exist_ok=True)
                path.write_text('artifact')
        real=runner.Pipeline(self.root,self.stages)
        with self.assertRaises(FileNotFoundError):
            real.validate_completion(stage,state)
        def report(count):
            return {'success':True,'numTotalTests':count,'numPassedTests':count,
                    'numFailedTests':0,'numPendingTests':0,
                    'testResults':[{'assertionResults':[{'status':'passed'}]*count}]}
        for name,count in [('unit',1),('integration',1),('acceptance',4)]:
            runner.atomic(evidence/'verification'/(name+'.json'),report(count))
        partial=self.root/'tests/acceptance/stage-02.test.js'
        partial.parent.mkdir(parents=True,exist_ok=True)
        partial.write_text('unfinished stage syntax')
        self.assertTrue(real.validate_completion(stage,state))
    def test_sigterm_stops_supervised_child_safely(self):
        pipeline=runner.Pipeline(self.root,self.stages)
        pipeline.directory.mkdir(parents=True)
        old=signal.signal(signal.SIGTERM,lambda *args: setattr(pipeline,'stop',True))
        timer=threading.Timer(0.2,lambda: os.kill(os.getpid(),signal.SIGTERM))
        try:
            timer.start()
            with self.assertRaises(runner.Stopped):
                pipeline.command([sys.executable,'-c','import time; time.sleep(60)'],pipeline.directory/'signal.log',10)
        finally:
            timer.cancel()
            timer.join()
            signal.signal(signal.SIGTERM,old)

    def test_remote_confirmation_outage_does_not_redevelop_completed_stage(self):
        first=FakePipeline(self.root,self.stages)
        self.assertEqual(self.execute(first),0)
        second=FakePipeline(self.root,self.stages)
        adapter=FakeGitHub()
        adapter.confirm_completed=mock.Mock(side_effect=RuntimeError('Remote unavailable'))
        second.make_github=lambda:adapter
        self.assertEqual(self.execute(second),1)
        self.assertEqual(second.exec_count,0)
        self.assertEqual(runner.state_for(self.root,'01')['status'],'completed')
        third=FakePipeline(self.root,self.stages)
        self.assertEqual(self.execute(third),0)
        self.assertEqual(third.exec_count,0)

    def test_actual_supervisor_timeout_kills_child_group(self):
        pipeline=runner.Pipeline(self.root,self.stages)
        pipeline.directory.mkdir(parents=True)
        code='import time; time.sleep(60)'
        started=time.monotonic()
        rc=pipeline.command([sys.executable,'-c',code],pipeline.directory/'timeout.log',0.2)
        self.assertEqual(rc,124)
        self.assertLess(time.monotonic()-started,12)
    def test_stop_handler_preserves_partial_files(self):
        partial=self.root/'work-in-progress.txt'
        partial.write_text('keep me')
        pipeline=FakePipeline(self.root,self.stages,stop_at=1)
        self.assertEqual(self.execute(pipeline),130)
        self.assertEqual(partial.read_text(),'keep me')
        self.assertEqual(runner.state_for(self.root,'01')['status'],'interrupted')


class ReportGateTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ustadesk-report-test-',dir=SOURCE/'.codex-progress/automation-tests')
        self.path=Path(self.temp.name)/'report.json'
    def tearDown(self):
        self.temp.cleanup()
    def report(self,**kwargs):
        data={'success':True,'numTotalTests':1,'numPassedTests':1,'numFailedTests':0,'numPendingTests':0,
              'testResults':[{'assertionResults':[{'status':'passed'}]}]}
        data.update(kwargs)
        runner.atomic(self.path,data)
    def test_destructive_migrations_rejected(self):
        path=self.path.with_suffix('.sql')
        for sql in ['DROP TABLE users;', 'TRUNCATE users;', 'DELETE FROM users;', 'ALTER TABLE users DROP COLUMN name;']:
            path.write_text(sql)
            with self.assertRaises(verify.GateFailure):
                verify.assert_safe_migrations([path])
        path.write_text('-- Do not DROP data\nCREATE TABLE sample (id integer); ALTER TABLE sample ADD COLUMN name text;')
        verify.assert_safe_migrations([path])

    def test_real_assertion_report_accepted(self):
        self.report()
        self.assertEqual(verify.assert_test_report(self.path,1),1)
    def test_no_tests_rejected(self):
        self.report(numTotalTests=0,numPassedTests=0,testResults=[])
        with self.assertRaises(verify.GateFailure):
            verify.assert_test_report(self.path,1)
    def test_skipped_tests_rejected(self):
        self.report(numPendingTests=1)
        with self.assertRaises(verify.GateFailure):
            verify.assert_test_report(self.path,1)
    def test_failed_assertion_rejected_even_if_success_flag_true(self):
        self.report(testResults=[{'assertionResults':[{'status':'failed'}]}])
        with self.assertRaises(verify.GateFailure):
            verify.assert_test_report(self.path,1)
    def test_minimum_count_enforced(self):
        self.report()
        with self.assertRaises(verify.GateFailure):
            verify.assert_test_report(self.path,8)


if __name__=='__main__':
    unittest.main()
