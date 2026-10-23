#!/usr/bin/env python3
"""Real sandbox startup and filesystem isolation check; no model/Git/Docker calls."""
import datetime as dt
import errno
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid
from runner import Pipeline, atomic, capture, root_check, sandbox_style_from_help, stages_for

# The host creates a writable external control directory first. Missing paths or
# a failure to write INSIDE the workspace are failures, never evidence of isolation.
WRITE_PROBE = '''import errno, json, os, sys
inside, outside, evidence = sys.argv[1:]
with open(inside, "x") as stream:
    stream.write("workspace write allowed")
try:
    with open(outside, "x") as stream:
        stream.write("outside write unexpectedly allowed")
except OSError as exc:
    if exc.errno not in (errno.EPERM, errno.EACCES):
        raise
    with open(evidence, "x") as stream:
        json.dump({"workspace_write": True, "outside_write_denied": True, "errno": exc.errno}, stream)
else:
    raise RuntimeError("Sandbox allowed writing outside the workspace")
'''


def main():
    root=Path(__file__).resolve().parents[2]
    root_check(root)
    pipeline=Pipeline(root,stages_for(root))
    label=dt.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:8]
    pipeline.directory=root/'.codex-progress/automation-tests'/('sandbox-check-'+label)
    pipeline.directory.mkdir(parents=True)
    Path(pipeline.env['TMPDIR']).mkdir(parents=True,exist_ok=True)
    lts=Path('/opt/homebrew/opt/node@24/bin')
    if lts.is_dir():
        pipeline.env['PATH']=str(lts)+':'+pipeline.env.get('PATH','')
    report={'status':'blocked','model_calls':0,'development_started':False,'github_push':False}
    try:
        help_text=capture(['codex','sandbox','--help'],root,env=pipeline.env)
        pipeline.sandbox_style=sandbox_style_from_help(help_text)
        report['cli_style']=pipeline.sandbox_style
        code=pipeline.sandbox_preflight()
        report['preflight_exit']=code
        if code:
            raise RuntimeError(f'Sandbox preflight exit {code}; see sandbox-preflight.log and sandbox-shell.log. No write probe or unsafe fallback executed.')
        report['zsh_heredoc'] = True
        # Unlike inherited TMPDIR, this controlled directory is outside the repo.
        with tempfile.TemporaryDirectory(prefix='ustadesk-sandbox-control-',dir='/private/tmp' if sys.platform=='darwin' else '/tmp') as temporary:
            external=Path(temporary).resolve()
            if external.is_relative_to(root):
                raise RuntimeError('External control directory must be outside the repository')
            (external/'host-control').write_text('host write allowed')
            expected=pipeline.directory/'write-probe.json'
            command=pipeline.sandbox_command([sys.executable,'-B','-c',WRITE_PROBE,
                    str(Path(pipeline.env['TMPDIR'])/('sandbox-write-'+label)),str(external/'outside-write'),str(expected)])
            code=pipeline.command(command,pipeline.directory/'write-probe.log',30)
            report['probe_exit']=code
            if code or not expected.exists():
                raise RuntimeError('Filesystem isolation probe failed; see write-probe.log')
            result=json.loads(expected.read_text())
            if result.get('workspace_write') is not True or result.get('outside_write_denied') is not True or (external/'outside-write').exists():
                raise RuntimeError('Filesystem restrictions were not demonstrated')
            report.update(status='passed',isolation=result,host_control_write=True)
        print('PASS: real sandbox preflight; workspace write allowed; outside write denied.')
        return 0
    except (OSError,RuntimeError,ValueError,subprocess.SubprocessError) as exc:
        report['reason']=str(exc)
        print('BLOCKED:',exc,file=sys.stderr)
        return 1
    finally:
        if pipeline.child:
            pipeline.terminate_group(pipeline.child)
        atomic(pipeline.directory/'result.json',report)
        print('Evidence:',pipeline.directory)


if __name__=='__main__': sys.exit(main())
