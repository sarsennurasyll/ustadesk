"""Task orchestration, migration and real commits against local-only bare remotes."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import unittest
from unittest import mock
import runner
import tasks
import verify_tasks
import test_runner as legacy_tests
import test_github_sync as git_tests
from github_sync import validate_subject, SyncError


class TaskGitHub(legacy_tests.FakeGitHub):
    def __init__(self): self.published=[]
    def synchronize(self,stage,evidence,snapshot):
        self.published.append(stage['id'])
        return {'commit':('a'+stage['id'].replace('-',''))*8,'branch':'codex/ustadesk-development','remote_confirmed':True}
    def reverify_if_uncommitted(self,*args): return False


class FakeTasks(tasks.TaskPipeline):
    def __init__(self,*args,stop_at=None,failed=False,**kwargs):
        super().__init__(*args,**kwargs)
        self.calls=[]
        self.exec_count=0
        self.stop_at=stop_at
        self.failed=failed
        self.adapter=TaskGitHub()
    def make_github(self): return self.adapter
    def prepare_services(self): self.calls.append('services')
    def validate_completion(self,task,state):
        if state.get('inherited_stage'):
            return super().validate_completion(task,state)
        self.calls.append('recheck-'+task['id'])
        return True
    def command(self,args,log_path,timeout,stdin=None,env=None):
        Path(log_path).write_text('mock process output\n')
        if 'exec' in args:
            self.exec_count+=1
            self.calls.append('exec-'+self.current_stage)
            if self.stop_at==self.exec_count: raise runner.Stopped()
            task=self.current_stage
            runner.atomic(Path(log_path).parent/'report.json',dict(stage=task[:2],task=task,status='completed',summary='Тестовый результат',changed_files=[],checks=['mock'],limitations=[],next_steps=[]))
        if 'verify_tasks.py' in ' '.join(args):
            ident=args[args.index('--task')+1]
            self.calls.append('verify-'+ident)
            evidence=Path(args[args.index('--evidence')+1])
            runner.atomic(evidence/'result.json',dict(stage=ident,passed=not self.failed))
            return int(self.failed)
        return 0


class TaskTests(unittest.TestCase):
    setUp=legacy_tests.PipelineTests.setUp
    tearDown=legacy_tests.PipelineTests.tearDown
    execute=legacy_tests.PipelineTests.execute
    def pipeline(self,**kwargs): return FakeTasks(self.root,tasks.tasks_for(self.root),**kwargs)

    def test_manifest_all_36_dependencies_and_unique_russian_subjects(self):
        rows=tasks.tasks_for(self.root)
        self.assertEqual(len(rows),36)
        self.assertEqual(len(set(t['commit'] for t in rows)),36)
        self.assertEqual([sum(t['parent_stage']==f'{n:02}' for t in rows) for n in range(1,10)],[4]*9)
        for t in rows:
            validate_subject(t['commit'])
            self.assertTrue(t['criteria'] and t['files'] and t['checks'])

    def test_36_ordered_calls_individual_states_and_publications(self):
        p=self.pipeline()
        self.assertEqual(self.execute(p),0)
        ids=[t['id'] for t in p.stages]
        self.assertEqual([c for c in p.calls if c.startswith('exec-')],['exec-'+i for i in ids])
        self.assertEqual(p.adapter.published,ids)
        self.assertTrue(all(runner.state_for(self.root,i)['status']=='completed' for i in ids))
        self.assertTrue(all(runner.state_for(self.root,f'{i:02}')['status']=='completed' for i in range(1,10)))
        self.assertEqual(runner.read_json(p.directory/'run-result.json')['status'],'completed')

    def test_mid_task_resume_preserves_files_and_never_repeats_confirmed_task(self):
        partial=self.root/'partial.js'
        partial.write_text('// keep existing implementation\n')
        first=self.pipeline(stop_at=3)
        self.assertEqual(self.execute(first),130)
        self.assertEqual(runner.state_for(self.root,'01-03')['status'],'interrupted')
        second=self.pipeline()
        self.assertEqual(self.execute(second),0)
        self.assertEqual([c for c in second.calls if c.startswith('exec-')][0],'exec-01-03')
        self.assertEqual(second.exec_count,34)
        self.assertEqual(partial.read_text(),'// keep existing implementation\n')
        self.assertEqual(runner.state_for(self.root,'01-03')['attempts_total'],2)

    def test_failure_never_publishes_or_advances_and_has_precise_log(self):
        p=self.pipeline(failed=True)
        self.assertEqual(self.execute(p),1)
        self.assertEqual(p.adapter.published,[])
        self.assertEqual(p.exec_count,2) # Original bounded repair retained.
        self.assertEqual(runner.state_for(self.root,'01-02')['status'],'pending')
        self.assertIn('Mandatory independent verification failed',(p.directory/'error.log').read_text())
        self.assertEqual(runner.read_json(p.directory/'run-result.json')['status'],'failed')

    def test_dependencies_prevent_publication(self):
        p=self.pipeline()
        with self.assertRaisesRegex(RuntimeError,'Unconfirmed'):
            p.dependencies(p.stages[1])
        self.assertEqual(p.adapter.published,[])

    def test_task_state_and_schema_are_protected(self):
        p=self.pipeline()
        before=p.control_hashes()
        runner.atomic(runner.state_path(self.root,'01-01'),{'stage':'01-01','status':'completed'})
        with self.assertRaisesRegex(RuntimeError,'Protected'):
            p.guard(before)

    def test_task_report_requires_parent_and_task_ids(self):
        p=self.pipeline()
        report=self.root/'report.json'
        data=dict(stage='01',task='01-01',status='completed',summary='Результат',changed_files=[],checks=[],limitations=[],next_steps=[])
        runner.atomic(report,data)
        self.assertEqual(p.validate_report(report,'01-01')['task'],'01-01')
        for change in [{'stage':'02'},{'task':'01-02'},{'changed_files':['../outside']}]:
            runner.atomic(report,dict(data,**change))
            with self.assertRaises(ValueError): p.validate_report(report,'01-01')

    def test_sandbox_and_task_schema_preserved(self):
        p=self.pipeline()
        args=p.exec_args(self.root)
        self.assertIn('workspace-write',args)
        self.assertIn('never',args)
        self.assertTrue(args[args.index('--output-schema')+1].endswith('task-report.schema.json'))
        args=p.verification_args('01-01',self.root)
        self.assertIn('--task',args)
        self.assertIn('workspace-write', ' '.join(args))

    def test_dry_run_enumerates_every_task_without_side_effects(self):
        before={str(p):p.read_bytes() for p in (self.root/'.codex-progress').rglob('*') if p.is_file()}
        output=io.StringIO()
        with mock.patch.object(tasks.TaskPipeline,'execute',side_effect=AssertionError('development')), contextlib.redirect_stdout(output):
            self.assertEqual(runner.main(['--root',str(self.root),'dry-run']),0)
        for t in tasks.tasks_for(self.root): self.assertIn(t['id']+' '+t['title'],output.getvalue())
        after={str(p):p.read_bytes() for p in (self.root/'.codex-progress').rglob('*') if p.is_file()}
        self.assertEqual(before,after)

    def test_status_required_fields_and_abrupt_kill_diagnosis(self):
        p=self.pipeline(stop_at=2)
        self.execute(p)
        summary=runner.read_json(p.directory/'run-result.json')
        summary['status']='running' # Simulate SIGKILL between durable transitions.
        runner.atomic(p.directory/'run-result.json',summary)
        output=io.StringIO()
        with contextlib.redirect_stdout(output): tasks.task_status(self.root)
        for text in ['Current stage: 01','Current task: 01-02','Completed: 1/36; Remaining: 35','interrupted','Last successful commit:','GitHub push:','Stop reason:','Error log:']:
            self.assertIn(text,output.getvalue())

    def legacy_completed(self):
        old=legacy_tests.FakePipeline(self.root,self.stages,stop_at=2)
        self.assertEqual(self.execute(old),130)
        state=runner.state_for(self.root,'01')
        for file in self.stages[0]['files']:
            path=self.root/file
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_text('legacy artifact\n')
        def report(count):
            return dict(success=True,numTotalTests=count,numPassedTests=count,numFailedTests=0,numPendingTests=0,testResults=[dict(assertionResults=[dict(status='passed')]*count)])
        evidence=self.root/state['evidence']/'verification'
        for name,count in [('unit',1),('integration',1),('acceptance',4)]:
            runner.atomic(evidence/(name+'.json'),report(count))
        return state

    def test_verified_legacy_stage_migrates_without_redevelopment_or_duplicate_commits(self):
        original=self.legacy_completed()
        p=self.pipeline(stop_at=1)
        self.assertEqual(self.execute(p),130)
        self.assertEqual(p.calls[-1],'exec-02-01')
        self.assertEqual(p.adapter.published,[])
        for n in range(1,5):
            state=runner.state_for(self.root,f'01-{n:02}')
            self.assertEqual(state['inherited_stage'],'01')
            self.assertEqual(state['github'],original['github'])
        self.assertEqual(runner.read_json(self.root/'.codex-progress/migration-backup/stages/01.json'),original)
        self.assertEqual(runner.state_for(self.root,'01'),original)

    def test_legacy_sync_pending_recovers_before_new_task(self):
        state=self.legacy_completed()
        state['status']='sync_pending'
        state['verified_snapshot']='snapshot'
        runner.atomic(runner.state_path(self.root,'01'),state)
        p=self.pipeline(stop_at=1)
        self.assertEqual(self.execute(p),130)
        self.assertEqual(p.adapter.published,['01'])
        self.assertEqual(p.calls[-1],'exec-02-01')

    def test_unproven_legacy_completed_is_not_silently_imported(self):
        runner.atomic(runner.state_path(self.root,'01'),dict(stage='01',status='completed',history=[],attempts_total=1,evidence='missing'))
        p=self.pipeline()
        self.assertEqual(self.execute(p),1)
        self.assertEqual(p.exec_count,0)
        self.assertNotEqual(runner.state_for(self.root,'01-02')['status'],'completed')

    def test_partial_legacy_reports_passed_to_first_task_without_discarding_code(self):
        runner.atomic(runner.state_path(self.root,'01'),dict(stage='01',status='interrupted',history=[],attempts_total=1,evidence='.codex-progress/runs/old/partial'))
        p=self.pipeline(stop_at=1)
        self.assertEqual(self.execute(p),130)
        state=runner.state_for(self.root,'01-01')
        self.assertEqual(state['legacy_stage_evidence'],'.codex-progress/runs/old/partial')
        self.assertIn(state['legacy_stage_evidence'],(p.directory/'stage-01-01-attempt-1/prompt.md').read_text())

    def test_saved_task_reports_reject_missing_suite_even_with_high_total(self):
        p=self.pipeline()
        rows=p.stages[:2]
        result=dict(success=True,numTotalTests=8,numPassedTests=8,numFailedTests=0,numPendingTests=0,
                    testResults=[dict(name=str(self.root/'tests/tasks/task-01-01.test.js'),assertionResults=[dict(status='passed')]*8)])
        evidence=self.root/'evidence'
        runner.atomic(evidence/'tasks.json',result)
        with self.assertRaisesRegex(RuntimeError,'01-02'):
            tasks.assert_task_reports(self.root,rows,evidence)

    def test_original_full_stage_gate_called_at_stage_boundary(self):
        # Inspect execution plan with commands stubbed, rather than installing an app.
        evidence=self.root/'evidence'
        evidence.mkdir()
        with mock.patch.dict('os.environ',TEST_DATABASE_URL='postgresql://example@127.0.0.1/ustadesk_test'):
            verifier=verify_tasks.TaskVerifier(self.root,'02-04',evidence)
        self.assertEqual(verifier.task['parent_stage'],'02')
        with mock.patch.dict('os.environ',TEST_DATABASE_URL='postgresql://example@127.0.0.1/ustadesk_test'), mock.patch.object(verify_tasks.Verifier,'run') as original:
            full=verifier.full_stage('02','full-stage')
        original.assert_called_once()
        self.assertTrue(runner.read_json(full/'result.json')['passed'])

    def test_completion_requires_actual_task_test_evidence(self):
        p=self.pipeline(stop_at=2)
        self.assertEqual(self.execute(p),130)
        state=runner.state_for(self.root,'01-01')
        # Fake model/verifier success alone cannot satisfy the production reader.
        real=tasks.TaskPipeline(self.root,tasks.tasks_for(self.root))
        with self.assertRaisesRegex(RuntimeError,'artifact'):
            real.validate_completion(real.stages[0],state)

    def test_missing_historical_proof_stops_without_redeveloping_published_task(self):
        first=self.pipeline(stop_at=2)
        self.assertEqual(self.execute(first),130)
        for _ in range(2):
            resumed=self.pipeline()
            resumed.validate_completion=lambda task,state:tasks.TaskPipeline.validate_completion(resumed,task,state)
            self.assertEqual(self.execute(resumed),1)
            self.assertEqual(resumed.exec_count,0)
            self.assertEqual(runner.state_for(self.root,'01-01')['status'],'completed')

    def test_corrupt_task_state_is_preserved_and_lock_released(self):
        path=runner.state_path(self.root,'08-01')
        path.write_text('broken state')
        p=self.pipeline()
        self.assertEqual(self.execute(p),1)
        self.assertEqual(p.exec_count,0)
        self.assertEqual(path.read_text(),'broken state')
        self.assertFalse(runner.lock_info(self.root)[0])
        self.assertEqual(runner.read_json(p.directory/'run-result.json')['status'],'failed')

    def test_corrupt_dependencies_and_duplicate_subjects_fail_closed(self):
        path=self.root/'.codex-progress/tasks.json'
        original=runner.read_json(path)
        for field,value in [('depends_on',[]),('commit',original['tasks'][0]['commit'])]:
            data=json.loads(json.dumps(original))
            data['tasks'][1][field]=value
            runner.atomic(path,data)
            with self.assertRaises(RuntimeError): tasks.tasks_for(self.root)

    def test_verifier_plan_retains_full_stage_and_cumulative_task_suites(self):
        for ident,expected in [('02-01',('01','prior-stage')),('02-04',('02','full-stage')),('09-04',('09','full-stage'))]:
            with self.subTest(task=ident):
                evidence=self.root/('verification-'+ident)
                evidence.mkdir()
                with mock.patch.dict('os.environ',TEST_DATABASE_URL='postgresql://example@127.0.0.1/ustadesk_test'):
                    verifier=verify_tasks.TaskVerifier(self.root,ident,evidence)
                full=evidence/'mock-stage'
                runner.atomic(full/'unit.json',{})
                runner.atomic(full/'integration.json',{})
                package=dict(private=True,workspaces=['apps/*'],scripts={s:'test' for s in ['lint','test:unit','test:integration','test:acceptance']},lockfileVersion=3,packages={'root':{}})
                with mock.patch.object(verify_tasks,'assert_artifacts'), mock.patch.object(verify_tasks,'assert_task_reports'), mock.patch.object(verify_tasks,'read_json',return_value=package), mock.patch.object(verifier,'full_stage',return_value=full) as full_gate, mock.patch.object(verifier,'command') as command, mock.patch.object(verifier,'tests') as test_gate:
                    verifier.run()
                full_gate.assert_called_once_with(*expected)
                self.assertEqual(len(test_gate.call_args.args[1]),[t['id'] for t in verifier.tasks].index(ident)+1)
                if ident>='09-02':
                    self.assertTrue(any(c.args[0]=='critical-dependency-audit' for c in command.call_args_list))


class TaskCommitTests(unittest.TestCase):
    setUp=git_tests.GitHubTests.setUp
    tearDown=git_tests.GitHubTests.tearDown
    git_global=git_tests.GitHubTests.git_global
    git=git_tests.GitHubTests.git
    count=git_tests.GitHubTests.count
    remote_head=git_tests.GitHubTests.remote_head
    reject_push=git_tests.GitHubTests.reject_push
    publish=git_tests.GitHubTests.publish
    def task(self):
        self.stage=dict(id='03-01',parent_stage='03',title='Управление клиентами',commit='feat(customers): добавлено управление клиентами мастерской')

    def test_conventional_commit_and_both_identity_trailers(self):
        self.task()
        result=self.publish()
        self.assertEqual(result['commit'],self.remote_head())
        body=self.git('log','-1','--format=%B')
        self.assertTrue(body.startswith(self.stage['commit']+'\n'))
        self.assertIn('UstaDesk-Stage: 03\n',body)
        self.assertIn('UstaDesk-Task: 03-01\n',body)
        self.assertEqual(self.count(),1)

    def test_task_push_failure_resume_same_commit_without_duplicates(self):
        self.task()
        hook=self.reject_push()
        snapshot=self.sync.snapshot()
        with self.assertRaises(SyncError): self.publish(snapshot=snapshot)
        sha=self.git('rev-parse','HEAD')
        hook.unlink()
        receipt=self.publish(git_tests.LocalSync(self.root,self.remote),snapshot)
        self.assertEqual(receipt['commit'],sha)
        self.assertEqual(self.remote_head(),sha)
        self.assertEqual(self.count(),1)

    def test_task_crash_after_commit_before_state_recovers_same_sha(self):
        self.task()
        snapshot=self.sync.snapshot()
        self.sync.crash_at='after_commit'
        with self.assertRaises(git_tests.InjectedCrash): self.publish(snapshot=snapshot)
        sha=self.git('rev-parse','HEAD')
        receipt=self.publish(git_tests.LocalSync(self.root,self.remote),snapshot)
        self.assertEqual(receipt['commit'],sha)
        self.assertEqual(self.count(),1)

    def test_task_crash_after_push_before_state_recovers_same_sha(self):
        self.task()
        snapshot=self.sync.snapshot()
        self.sync.crash_at='after_push'
        with self.assertRaises(git_tests.InjectedCrash): self.publish(snapshot=snapshot)
        sha=self.remote_head()
        receipt=self.publish(git_tests.LocalSync(self.root,self.remote),snapshot)
        self.assertEqual(receipt['commit'],sha)
        self.assertEqual(self.count(),1)

    def test_empty_followup_task_does_not_create_duplicate_commit(self):
        self.task()
        self.publish()
        self.stage=dict(self.stage,id='03-02',commit='feat(devices): добавлен учёт устройств клиентов')
        with self.assertRaisesRegex(SyncError,'No verified source changes'): self.publish()
        self.assertEqual(self.count(),1)

    def test_invalid_commit_messages_rejected_before_commit(self):
        for subject in ['feat(auth): added login','feat(Авторизация): добавлен вход','feat(auth): этап 2','feat(auth): добавлен вход\nignored','Этап 03','feat: добавлен вход']:
            with self.subTest(subject=subject), self.assertRaises(SyncError): validate_subject(subject)
        self.task()
        self.stage['commit']='feat(auth): added login'
        with self.assertRaises(SyncError): self.publish()
        self.assertEqual(self.git('rev-parse','--verify','HEAD',check=False),'')


class TaskPublicationTests(unittest.TestCase):
    setUp=git_tests.PublicationPipelineTests.setUp
    tearDown=git_tests.PublicationPipelineTests.tearDown
    execute=legacy_tests.PipelineTests.execute

    def pipeline(self,**kwargs):
        pipeline=FakeTasks(self.root,tasks.tasks_for(self.root),**kwargs)
        pipeline.make_github=lambda:git_tests.LocalSync(self.root,self.remote)
        return pipeline

    def head(self):
        return subprocess.check_output(['git','-C',str(self.root),'rev-parse','HEAD'],text=True).strip()

    def assert_recovery(self,first):
        self.assertEqual(self.execute(first),1)
        self.assertEqual(runner.state_for(self.root,'01-01')['status'],'sync_pending')
        before=self.head()
        second=self.pipeline(stop_at=1)
        self.assertEqual(self.execute(second),130)
        self.assertEqual(self.head(),before)
        self.assertEqual(runner.state_for(self.root,'01-01')['status'],'completed')
        self.assertEqual([c for c in second.calls if c.startswith('exec-')],['exec-01-02'])
        count=subprocess.check_output(['git','-C',str(self.root),'rev-list','--count','HEAD'],text=True).strip()
        self.assertEqual(count,'1')

    def test_task_runner_crash_after_commit_recovers_before_next_model_call(self):
        first=self.pipeline()
        adapter=git_tests.LocalSync(self.root,self.remote)
        adapter.crash_at='after_commit'
        first.make_github=lambda:adapter
        self.assert_recovery(first)

    def test_task_runner_crash_after_remote_confirmation_keeps_same_commit(self):
        first=self.pipeline()
        adapter=git_tests.LocalSync(self.root,self.remote)
        adapter.crash_at='after_remote_confirmation'
        first.make_github=lambda:adapter
        self.assert_recovery(first)

    def test_task_runner_failed_tests_never_commit(self):
        first=self.pipeline(failed=True)
        self.assertEqual(self.execute(first),1)
        check=subprocess.run(['git','-C',str(self.root),'rev-parse','--verify','HEAD'],capture_output=True)
        self.assertEqual(check.returncode,128)

    def test_task_runner_rejected_push_keeps_commit_and_recovers_first(self):
        hook=self.remote/'hooks/pre-receive'
        hook.write_text('#!/bin/sh\nexit 1\n')
        hook.chmod(0o755)
        first=self.pipeline()
        self.assertEqual(self.execute(first),1)
        before=self.head()
        hook.unlink()
        second=self.pipeline(stop_at=1)
        self.assertEqual(self.execute(second),130)
        self.assertEqual(self.head(),before)
        self.assertEqual(runner.state_for(self.root,'01-01')['status'],'completed')
        self.assertEqual([c for c in second.calls if c.startswith('exec-')],['exec-01-02'])


if __name__=='__main__': unittest.main()
