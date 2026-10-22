"""Skills/config/context integration tests; no model, plugin install or network."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest import mock
import runner
import skills
import tasks
import test_runner as runner_tests
from github_sync import GitHubSync, SyncError


class SkillsTests(unittest.TestCase):
    setUp=runner_tests.PipelineTests.setUp
    tearDown=runner_tests.PipelineTests.tearDown

    def test_eight_valid_single_purpose_skills_without_executables(self):
        routes=skills.validate_skills(self.root)
        self.assertEqual(len(skills.NAMES),8)
        self.assertEqual(len(routes['tasks']),36)
        for name in skills.NAMES:
            info=skills.metadata(self.root/'.agents/skills'/name/'SKILL.md')
            self.assertEqual(info['name'],name)
            self.assertTrue(info['body'].strip())
        self.assertEqual(len(skills.SKILL_FILES),11)

    def test_domain_routing_for_mobile_auth_database_and_performance(self):
        cases={'01-03':{'context','mobile','testing'},'02-01':{'context','backend','security','database'},
               '06-02':{'context','backend','database','testing'},'09-03':{'context','performance','database','testing'}}
        for identifier,expected in cases.items():
            actual={s['name'].removeprefix('ustadesk-') for s in skills.selection(self.root,identifier)}
            self.assertEqual(actual,expected)

    def test_no_task_loads_all_skills_or_unselected_bodies(self):
        pipeline=tasks.TaskPipeline(self.root,tasks.tasks_for(self.root))
        # prompt requires confirmed dependencies; only the first task has none.
        for task in pipeline.stages:
            with mock.patch.object(pipeline,'dependencies'):
                prompt=pipeline.prompt(task,1,'')
            selected=skills.selection(self.root,task['id'])
            self.assertLessEqual(len(selected),4)
            for name in skills.NAMES:
                self.assertEqual('$'+name in prompt,name in {s['name'] for s in selected})
                body=skills.metadata(self.root/'.agents/skills'/name/'SKILL.md')['body']
                self.assertNotIn(body,prompt)

    def test_selected_skills_protected_against_model_changes(self):
        p=tasks.TaskPipeline(self.root,tasks.tasks_for(self.root))
        hashes=p.control_hashes()
        file=self.root/'.agents/skills/ustadesk-security/SKILL.md'
        file.write_text(file.read_text()+'\nWeakened policy\n')
        with self.assertRaisesRegex(RuntimeError,'Protected'):
            p.guard(hashes)

    def test_extra_script_or_extra_skill_rejected(self):
        directory=self.root/'.agents/skills/ustadesk-context'
        path=directory/'run.py'
        path.write_text('print("not executed")\n')
        with self.assertRaisesRegex(RuntimeError,'Unreviewed'):
            skills.validate_skills(self.root)

    def test_symlink_resource_is_rejected_without_following_it(self):
        path=self.root/'.agents/skills/ustadesk-context/escape.md'
        path.symlink_to(self.root/'PROGRESS.md')
        with self.assertRaisesRegex(RuntimeError,'Unsafe'):
            skills.validate_skills(self.root)
        p=tasks.TaskPipeline(self.root,tasks.tasks_for(self.root))
        with self.assertRaisesRegex(RuntimeError,'Unsafe'):
            p.control_hashes()

    def test_missing_reference_is_not_silently_ignored(self):
        path=self.root/'.agents/skills/ustadesk-database/references/transactions.md'
        path.unlink() # Test-owned copy only.
        with self.assertRaisesRegex(RuntimeError,'Missing'):
            skills.validate_skills(self.root)

    def test_corrupt_skill_frontmatter_rejected(self):
        path=self.root/'.agents/skills/ustadesk-context/SKILL.md'
        path.write_text('---\nname: other\ndescription: "invalid"\n---\n\nInstructions\n')
        with self.assertRaisesRegex(RuntimeError,'mismatch'):
            skills.validate_skills(self.root)

    def test_incomplete_or_overbroad_routing_rejected(self):
        path=self.root/'.codex-progress/skills-routing.json'
        original=runner.read_json(path)
        changed=json.loads(json.dumps(original));changed['tasks'].pop('02-01')
        runner.atomic(path,changed)
        with self.assertRaisesRegex(RuntimeError,'36 tasks'): skills.validate_skills(self.root)
        changed=json.loads(json.dumps(original));changed['tasks']['02-01']=list(skills.NAMES)
        runner.atomic(path,changed)
        with self.assertRaisesRegex(RuntimeError,'overbroad'): skills.validate_skills(self.root)

    def test_current_task_ids_cannot_escape_repository(self):
        with self.assertRaisesRegex(RuntimeError,'Unknown'):
            skills.selection(self.root,'../../outside')

    def test_context_does_not_embed_report_content_or_environment(self):
        evidence=self.root/'.codex-progress/runs/synthetic'
        runner.atomic(evidence/'report.json',{'summary':'DO_NOT_EMBED_PRIVATE_REPORT_CONTENT'})
        runner.atomic(runner.state_path(self.root,'01-04'),{'stage':'01-04','status':'completed','evidence':str(evidence.relative_to(self.root))})
        task=tasks.tasks_for(self.root)[4]
        with mock.patch.dict('os.environ',ARBITRARY_SECRET='placeholder_DO_NOT_EMBED_ENVIRONMENT'):
            packet=skills.context_packet(self.root,task)
        text=json.dumps(packet)
        self.assertNotIn('DO_NOT_EMBED',text)
        self.assertEqual(packet['dependencies'][0]['evidence'],str(evidence.relative_to(self.root)))

    def test_unsafe_dependency_evidence_path_rejected(self):
        runner.atomic(runner.state_path(self.root,'01-04'),{'stage':'01-04','status':'completed','evidence':'../external'})
        with self.assertRaisesRegex(RuntimeError,'Unsafe dependency'):
            skills.context_packet(self.root,tasks.tasks_for(self.root)[4])

    def test_context_persists_between_independent_cli_processes(self):
        args=[sys.executable,'-B',str(self.root/'scripts/automation/runner.py'),'--root',str(self.root),'skills','--task','01-01']
        first=json.loads(subprocess.check_output(args,cwd=self.root,text=True))
        memory=self.root/first['start_with'][0]
        memory.write_text(memory.read_text()+'\nSynthetic durable architecture fact.\n')
        second=json.loads(subprocess.check_output(args,cwd=self.root,text=True))
        self.assertEqual(second['task'],first['task'])
        # A fresh interpreter resolves the packet's file, rather than conversation memory.
        result=subprocess.check_output([sys.executable,'-B','-c','from pathlib import Path; import sys; print(Path(sys.argv[1]).read_text())',str(self.root/second['start_with'][0])],text=True)
        self.assertIn('Synthetic durable architecture fact.',result)
        self.assertNotIn('Synthetic durable architecture fact.',json.dumps(second))

    def test_skills_inspection_is_read_only_and_cannot_select_partial_development(self):
        before={str(p):p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(runner.main(['--root',str(self.root),'skills','--task','06-02']),0)
        after={str(p):p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        self.assertEqual(before,after)
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(runner.main(['--root',str(self.root),'run','--task','06-02']),2)
        self.assertFalse((self.root/'.codex-progress/run.lock').exists())

    def test_selected_skills_do_not_change_execution_permissions(self):
        p=tasks.TaskPipeline(self.root,tasks.tasks_for(self.root))
        p.current_stage='02-01'
        args=p.exec_args(self.root)
        for flag in ['--ignore-user-config','--ephemeral','workspace-write','never']:
            self.assertIn(flag,args)
        for flag in ['--add-dir','--ignore-rules','--yolo','--dangerously-bypass-approvals-and-sandbox','--dangerously-bypass-hook-trust']:
            self.assertNotIn(flag,args)

    def test_only_reviewed_skills_and_safe_memory_pass_publication_policy(self):
        sync=GitHubSync(self.root,self.root/'.codex-progress/runs/scanner')
        for relative in skills.CONTROL_FILES+skills.MEMORY_FILES:
            sync.scan_content(relative,(self.root/relative).read_bytes())
        for relative in ['.agents/skills/ustadesk-context/run.sh','.agents/plugins/hooks.json','.agents/skills/other/SKILL.md']:
            with self.assertRaises(SyncError): sync._path_policy(relative)


if __name__=='__main__': unittest.main()
