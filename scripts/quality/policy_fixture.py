"""Isolated real Git repositories for policy regressions; never GitHub."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
import uuid
from source_policy import SourcePolicy, BRANCH

SOURCE = Path(__file__).resolve().parents[2]


class PolicyFixture:
    def setUp(self):
        base = SOURCE / '.local/tmp/quality-tests'
        base.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix='policy-', dir=base)
        self.base = Path(self.temp.name).resolve()
        self.root, self.remote = self.base / 'working', self.base / 'remote.git'
        self.root.mkdir()
        self.git_global(['init', '--bare', '-q', str(self.remote)])
        self.git_global(['init', '-q', '-b', BRANCH, str(self.root)])
        self.git('config', 'user.name', 'Synthetic policy test')
        self.git('config', 'user.email', 'automation@example.test')
        self.git('remote', 'add', 'origin', str(self.remote))
        (self.root / '.local/legacy-states').mkdir(parents=True)
        (self.root / '.gitignore').write_text('.local/\n')
        (self.root / 'README.md').write_text('Synthetic source\n')
        for directory in ['infrastructure', '.agents/skills']:
            shutil.copytree(SOURCE / directory, self.root / directory)
        self.sync = SourcePolicy(self.root, self.root / '.local/evidence')

    def tearDown(self):
        self.temp.cleanup()

    def git_global(self, args, **kwargs):
        env = {k:v for k,v in os.environ.items() if not k.startswith(('GIT_', 'GITLEAKS_'))}
        return subprocess.run(['git', *args], env=env, check=True, capture_output=True, **kwargs).stdout

    def git(self, *args, check=True):
        env = {k:v for k,v in os.environ.items() if not k.startswith(('GIT_', 'GITLEAKS_'))}
        result = subprocess.run(['git', *args], cwd=self.root, env=env, capture_output=True)
        if check and result.returncode:
            raise RuntimeError(result.stderr.decode())
        return result.stdout.decode().strip()

    def stage_check(self):
        self.git('add', '.')
        self.sync.check_staged_whitespace(self.sync.env)
        self.sync.scan_index(run_gitleaks=False)
