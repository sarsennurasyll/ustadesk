"""Current CLI regression and fail-closed policy checks; no model/network calls."""
import argparse
import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import re
import unittest
from unittest import mock
import runner
import tasks
import check_sandbox
import test_runner as legacy

CURRENT_HELP='Usage: codex sandbox [OPTIONS] [COMMAND]...\n  -P, --permission-profile <NAME>\n      --include-managed-config\n  -C, --cd <DIR>\n'


def current_parser(args):
    parser=argparse.ArgumentParser()
    parser.add_argument('--permission-profile',required=True)
    parser.add_argument('--include-managed-config',action='store_true')
    parser.add_argument('--cd',required=True)
    parser.add_argument('-c',action='append',default=[])
    return parser.parse_known_args(args[2:])


class ProfilesTests(unittest.TestCase):
    setUp=legacy.PipelineTests.setUp
    tearDown=legacy.PipelineTests.tearDown

    def pipeline(self):
        p=runner.Pipeline(self.root,self.stages)
        p.sandbox_style=runner.sandbox_style_from_help(CURRENT_HELP)
        return p

    def test_current_help_selects_profile_not_native_legacy(self):
        self.assertEqual(runner.sandbox_style_from_help(CURRENT_HELP),'permission-profile')
        self.assertEqual(runner.sandbox_style_from_help('Commands:\n  macos Test sandbox\n'),'legacy-macos')
        self.assertEqual(runner.sandbox_style_from_help('Usage: codex sandbox [OPTIONS]'),'native')

    def test_old_preflight_reproduces_missing_required_profile(self):
        with contextlib.redirect_stderr(io.StringIO()),self.assertRaises(SystemExit) as failure:
            current_parser(['codex','sandbox','--cd',str(self.root),'--','/usr/bin/true'])
        self.assertEqual(failure.exception.code,2)

    def test_new_preflight_supplies_required_profile_and_real_command(self):
        p=self.pipeline()
        args=p.sandbox_command(['/usr/bin/true'])
        parsed,command=current_parser(args)
        self.assertEqual(parsed.permission_profile,runner.PERMISSION_PROFILE)
        self.assertTrue(parsed.include_managed_config)
        self.assertEqual(parsed.cd,str(self.root))
        self.assertEqual(command,['--','/usr/bin/true'])
        self.assertNotIn('--sandbox',args)
        self.assertNotIn('sandbox_mode',' '.join(args))
        self.assertNotIn('sandbox_workspace_write',' '.join(args))

    def test_derived_workspace_keeps_restricted_temp_and_no_extra_roots(self):
        # The CLI inline table uses JSON literals with quoted keys and '='.
        # Inspect that restricted form without adding tomllib (Python 3.11+).
        inline=runner.PERMISSION_CONFIG.split(' = ',1)[1]
        config={'permissions':json.loads(re.sub(r'("(?:[^"\\]|\\.)*")\s*=',r'\1:',inline))}
        profile=config['permissions'][runner.PERMISSION_PROFILE]
        self.assertEqual(profile['extends'],':workspace')
        self.assertEqual(profile['workspace_roots'],{})
        self.assertEqual(profile['filesystem'][':slash_tmp'],'read')
        self.assertEqual(profile['filesystem'][':tmpdir'],'read')
        self.assertEqual(profile['filesystem'][':workspace_roots'],{'.':'write','.codex-progress/tmp':'write'})
        self.assertEqual(profile['network'],{'enabled':True})

    def test_exec_and_verifier_select_identical_policy_without_mixed_flags(self):
        p=self.pipeline()
        execution=p.exec_args(self.root)
        verifier=p.verification_args('01',self.root)
        self.assertIn('default_permissions="'+runner.PERMISSION_PROFILE+'"',execution)
        self.assertIn(runner.PERMISSION_CONFIG,execution)
        self.assertIn(runner.PERMISSION_CONFIG,verifier)
        self.assertNotIn('--sandbox',execution)
        self.assertNotIn('--permission-profile',execution) # exec 0.163 uses config selection.
        self.assertIn('never',execution)
        self.assertIn('--ignore-user-config',execution)
        self.assertNotIn('sandbox_workspace_write',' '.join(execution))

    def test_task_schema_and_skill_routing_preserved_with_profiles(self):
        p=tasks.TaskPipeline(self.root,tasks.tasks_for(self.root))
        p.sandbox_style='permission-profile'
        args=p.exec_args(self.root)
        self.assertTrue(args[args.index('--output-schema')+1].endswith('task-report.schema.json'))
        verifier=p.verification_args('01-01',self.root)
        self.assertIn('--task',verifier)
        current_parser(verifier)
        self.assertIn(runner.PERMISSION_CONFIG,args)

    def execute_current(self,pipeline):
        checks=[{'check':'Codex flags','ok':True,'detail':'permission-profile'}]
        real_popen=subprocess.Popen
        def spawn(args,**kwargs):
            return mock.Mock() if args[0]=='caffeinate' else real_popen(args,**kwargs)
        with mock.patch.object(runner,'diagnostics',return_value=checks),mock.patch.object(runner.subprocess,'Popen',side_effect=spawn),contextlib.redirect_stdout(io.StringIO()):
            return pipeline.execute()

    def test_runner_current_cli_preflight_passes_before_model_calls(self):
        parent=self
        class StrictCLI(legacy.FakePipeline):
            def command(self,args,log_path,timeout,stdin=None,env=None):
                if args[:2]==['codex','sandbox'] and args[-1]=='/usr/bin/true':
                    current_parser(args)
                if 'exec' in args:
                    parent.assertNotIn('--sandbox',args)
                    parent.assertIn(runner.PERMISSION_CONFIG,args)
                return super().command(args,log_path,timeout,stdin,env)
        p=StrictCLI(self.root,self.stages)
        self.assertEqual(self.execute_current(p),0)
        self.assertEqual(p.exec_count,9)

    def test_actual_sandbox_failure_never_starts_services_or_development(self):
        class Denied(legacy.FakePipeline):
            def command(self,args,log_path,timeout,stdin=None,env=None):
                if args[:2]==['codex','sandbox'] and args[-1]=='/usr/bin/true':
                    current_parser(args)
                    Path(log_path).write_text('sandbox_apply: Operation not permitted\n')
                    return 71
                return super().command(args,log_path,timeout,stdin,env)
        p=Denied(self.root,self.stages)
        self.assertEqual(self.execute_current(p),1)
        self.assertEqual(p.exec_count,0)
        self.assertNotIn('services',p.calls)
        self.assertEqual(runner.state_for(self.root,'01')['attempts_total'],0)

    def test_heredoc_failure_never_starts_services_or_development(self):
        class DeniedShell(legacy.FakePipeline):
            def command(self,args,log_path,timeout,stdin=None,env=None):
                if args[-1] == runner.HEREDOC_PROBE:
                    Path(log_path).write_text("zsh: can't create temp file for here document: operation not permitted\n")
                    return 1
                return super().command(args,log_path,timeout,stdin,env)
        p=DeniedShell(self.root,self.stages)
        self.assertEqual(self.execute_current(p),1)
        self.assertEqual(p.exec_count,0)
        self.assertNotIn('services',p.calls)
        self.assertEqual(runner.state_for(self.root,'01')['attempts_total'],0)

    def test_filtered_task_environment_supports_real_zsh_heredoc(self):
        p=tasks.TaskPipeline(self.root,tasks.tasks_for(self.root))
        Path(p.env['TMPDIR']).mkdir(parents=True,exist_ok=True)
        settings=p.exec_args(self.root)
        allowed=json.loads(next(x.split('=',1)[1] for x in settings
            if x.startswith('shell_environment_policy.include_only=')))
        filtered={key:value for key,value in p.env.items() if key in allowed}
        result=subprocess.run(['/bin/zsh','-fc',runner.HEREDOC_PROBE],env=filtered,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertIn('PASS: zsh heredoc inside workspace',result.stdout)
        self.assertEqual(filtered['TMPPREFIX'],str(self.root/'.codex-progress/tmp/zsh'))

    def test_inherited_outside_tmp_prefix_is_overridden(self):
        with mock.patch.dict(os.environ,{'TMPPREFIX':'/private/tmp/untrusted-zsh'}):
            p=self.pipeline()
        self.assertEqual(p.env['TMPPREFIX'],str(self.root/'.codex-progress/tmp/zsh'))

    def test_write_probe_rejects_unconfined_execution_as_success(self):
        evidence=self.root/'probe'
        evidence.mkdir()
        result=subprocess.run([sys.executable,'-B','-c',check_sandbox.WRITE_PROBE,
             str(evidence/'inside'),str(evidence/'outside'),str(evidence/'evidence.json')],capture_output=True,text=True)
        self.assertNotEqual(result.returncode,0)
        self.assertIn('allowed writing outside',result.stderr)
        self.assertFalse((evidence/'evidence.json').exists())


if __name__=='__main__': unittest.main()
