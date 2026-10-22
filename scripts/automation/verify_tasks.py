#!/usr/bin/env python3
"""Independent cumulative task gates; original stage verifier remains mandatory."""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
from runner import atomic, inside, read_json, state_for
from tasks import tasks_for, assert_artifacts, assert_task_reports
from verify import Verifier, require, assert_safe_migrations


class TaskVerifier(Verifier):
    def __init__(self, root, task, evidence):
        self.tasks=tasks_for(root)
        selected=[t for t in self.tasks if t['id']==task]
        require(len(selected)==1,'Unknown task')
        self.task=selected[0]
        super().__init__(root,self.task['parent_stage'],evidence)
        self.previous=[t for t in self.tasks if t['id']<=task and not state_for(root,t['id']).get('inherited_stage')]

    def full_stage(self, parent, label):
        directory=self.evidence/label
        directory.mkdir()
        verifier=Verifier(self.root,parent,directory)
        verifier.run()
        atomic(directory/'result.json',{'stage':parent,'passed':True,'checks':verifier.results})
        self.results.append({'check':label,'stage':parent,'passed':True})
        return directory

    def run(self):
        task=self.task
        assert_artifacts(self.root,self.previous)
        package=read_json(self.root/'package.json')
        require(package.get('private') is True and bool(package.get('workspaces')),'Private npm workspaces required')
        require(all(package.get('scripts',{}).get(s) for s in ['lint','test:unit','test:integration','test:acceptance']),'Root scripts required')
        lock=read_json(self.root/'package-lock.json')
        require(lock.get('lockfileVersion',0)>=2 and bool(lock.get('packages')),'Real lockfile required')
        for directory in ['apps','services/api/src','packages/shared']:
            for path in (self.root/directory).rglob('*'):
                if any(p in ['node_modules','dist','.expo'] for p in path.parts):
                    continue
                require(not path.is_symlink() or inside(self.root,path),'Source symlink outside repository')
                require(path.suffix not in ['.ts','.tsx'],'Application code must be JavaScript')
        if task['id'].endswith('04'):
            full=self.full_stage(task['parent_stage'],'full-stage')
            for name in ['unit','integration']:
                shutil.copyfile(full/(name+'.json'),self.evidence/(name+'.json'))
        elif task['parent_stage']!='01':
            # Every task retains all independent gates of completed parent phases.
            prior=self.full_stage(f"{int(task['parent_stage'])-1:02}",'prior-stage')
            for name in ['unit','integration']:
                shutil.copyfile(prior/(name+'.json'),self.evidence/(name+'.json'))
        else:
            if task['id']>='01-02':
                schema=self.root/'services/api/prisma/schema.prisma'
                require('postgresql' in schema.read_text(),'PostgreSQL required')
                migrations=list((schema.parent/'migrations').glob('*/migration.sql'))
                require(bool(migrations),'Real additive migrations required')
                assert_safe_migrations(migrations)
                prisma=self.cli('prisma/build/index.js','services/api')
                for label,args in [('prisma-validate',['validate']),('test-db-migrations',['migrate','deploy']),('prisma-generate',['generate'])]:
                    self.command(label,['node',prisma,*args,'--schema',str(schema)])
            self.command('lint',['node',self.cli('eslint/bin/eslint.js'),'.','--max-warnings=0'])
            self.tests('unit',['tests/unit'],1)
            if task['id']>='01-02':
                self.tests('integration',['tests/integration'],1)
            if task['id']>='01-03':
                output=self.evidence/'mobile-export'
                self.command('expo-android-export',['node',self.cli('expo/bin/cli','apps/mobile'),'export','--platform','android','--output-dir',str(output)],cwd=self.root/'apps/mobile')
                require(output.is_dir() and any(p.is_file() and p.stat().st_size for p in output.rglob('*')),'Empty Expo export')
        suites=['tests/tasks/task-'+t['id']+'.test.js' for t in self.previous]
        if suites:
            self.tests('tasks',suites,sum(t['min_acceptance_tests'] for t in self.previous))
            assert_task_reports(self.root,self.previous,self.evidence)
        else:
            self.results.append({'check':'legacy-inherited-stage-suites','passed':True})
        # Independent HTTP probes advance only when their required contracts exist.
        milestones={'01-02':1,'02-01':2,'03-02':3,'04-02':4,'05-02':5,'06-03':6,'07-02':7,'08-01':8,'09-01':9}
        level=max([n for ident,n in milestones.items() if ident<=task['id']] or [0])
        if level:
            self.command('task-contract-probe',['python3',str(self.root/'scripts/automation/probe.py'),
                         '--root',str(self.root),'--stage',f'{level:02}','--evidence',str(self.evidence)])
        if task['id']>='07-03' and not task['id'].endswith('04') and task['parent_stage']=='07':
            output=self.evidence/'customer-web'
            self.command('customer-web-build',['node',self.cli('vite/bin/vite.js','apps/customer-web'),'build','--outDir',str(output)],cwd=self.root/'apps/customer-web')
            require((output/'index.html').is_file(),'Web build missing')
        if task['id']>='09-02':
            self.command('critical-dependency-audit',['npm','audit','--audit-level=critical'])
        self.results.append({'check':'all-required-task-gates','task':task['id'],'passed':True})


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',type=Path,required=True)
    parser.add_argument('--task',required=True)
    parser.add_argument('--evidence',type=Path,required=True)
    args=parser.parse_args()
    root,evidence=args.root.resolve(),args.evidence.resolve()
    verifier=None
    try:
        verifier=TaskVerifier(root,args.task,evidence)
        verifier.run()
        atomic(evidence/'result.json',{'stage':args.task,'parent_stage':args.task[:2],'passed':True,'checks':verifier.results})
        return 0
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as exc:
        print('FAIL:',exc,file=sys.stderr,flush=True)
        if inside(root,evidence):
            atomic(evidence/'result.json',{'stage':args.task,'passed':False,'error':str(exc),'checks':verifier.results if verifier else []})
        return 1


if __name__=='__main__':
    sys.exit(main())
