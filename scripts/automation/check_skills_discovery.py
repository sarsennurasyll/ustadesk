#!/usr/bin/env python3
"""Validate actual CLI skill discovery without creating a thread or model turn."""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import re
import selectors
import subprocess
import sys
import time
from runner import atomic, root_check
from skills import NAMES, validate_skills


def check(root, label):
    root_check(root)
    validate_skills(root)
    output=root/'.codex-progress/automation-tests'
    output.mkdir(exist_ok=True)
    home=output/('skills-audit-home-'+label)
    if home.is_symlink():
        raise RuntimeError('Unsafe audit home')
    home.mkdir(exist_ok=True)
    env=dict(os.environ,CODEX_HOME=str(home))
    lts=Path('/opt/homebrew/opt/node@24/bin')
    if lts.is_dir():
        env['PATH']=str(lts)+':'+env.get('PATH','')
    # No auth/config is copied. A new home also models --ignore-user-config.
    with (output/('skills-discovery-'+label+'.stderr.log')).open('w') as error_log:
        process=subprocess.Popen(['codex','--no-daemon','-a','never','app-server','--stdio'],
                                 cwd=root,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                                 stderr=error_log,text=True,bufsize=1,start_new_session=True)
        def request(method, params, identifier=None):
            value={'jsonrpc':'2.0','method':method,'params':params}
            if identifier is not None: value['id']=identifier
            process.stdin.write(json.dumps(value)+'\n')
            process.stdin.flush()
        def response(identifier):
            deadline=time.monotonic()+25
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout,selectors.EVENT_READ)
                while time.monotonic()<deadline:
                    if not selector.select(1): continue
                    line=process.stdout.readline()
                    if not line: raise RuntimeError('CLI app-server exited; see discovery stderr log')
                    value=json.loads(line)
                    if value.get('id')==identifier:
                        if 'error' in value: raise RuntimeError('CLI discovery error: '+str(value['error']))
                        return value['result']
            raise RuntimeError('CLI discovery timed out; no model turn requested')
        try:
            request('initialize',{'clientInfo':{'name':'ustadesk-skills-audit','version':'1.0.0'}},1)
            response(1)
            request('initialized',{})
            request('skills/list',{'cwds':[str(root)],'forceReload':True},2)
            result=response(2)
            entries=[e for e in result['data'] if Path(e['cwd']).resolve()==root]
            if len(entries)!=1 or entries[0]['errors']:
                raise RuntimeError('CLI returned missing cwd or skill parse errors')
            found=[s for s in entries[0]['skills'] if s['scope']=='repo']
            if {s['name'] for s in found}!=set(NAMES) or len(found)!=len(NAMES):
                raise RuntimeError('CLI did not discover exactly the eight project skills')
            for skill in found:
                expected=root/'.agents/skills'/skill['name']/'SKILL.md'
                if not skill['enabled'] or Path(skill['path']).resolve()!=expected.resolve():
                    raise RuntimeError('Project skill disabled or path mismatch')
            atomic(output/('skills-discovery-'+label+'.json'),{
                'passed':True,'skills':found,'errors':[],'model_turns':0,
                'methods':['initialize','initialized','skills/list'],
                'isolated_codex_home':str(home),'cwd':str(root)})
            print(f'PASS: {len(found)}/8 project skills discovered, enabled, zero parse errors; zero model turns.')
            return 0
        finally:
            process.terminate()
            try: process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            process.stdin.close()
            process.stdout.close()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root',type=Path,default=Path(__file__).resolve().parents[2])
    parser.add_argument('--label',default='local')
    args=parser.parse_args()
    try:
        if not re.fullmatch(r'[a-z0-9-]{1,40}',args.label):
            raise RuntimeError('Use a short lowercase audit label')
        return check(args.root.resolve(),args.label)
    except (OSError,ValueError,RuntimeError,KeyError,subprocess.SubprocessError) as exc:
        print('FAIL:',exc,file=sys.stderr)
        return 1


if __name__=='__main__': sys.exit(main())
