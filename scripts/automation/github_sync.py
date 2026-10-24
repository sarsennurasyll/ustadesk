"""Runner-owned publication transaction. No model, force push, merge or reset."""
from __future__ import annotations
import datetime as dt
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import signal
import subprocess
import time
import uuid
from runner import atomic, inside, read_json, stamp

REPOSITORY = 'sarsennurasyll/ustadesk'
URL = 'https://github.com/' + REPOSITORY + '.git'
BRANCH = 'codex/ustadesk-development'
REF = 'refs/heads/' + BRANCH
AUTH_COMMANDS = 'brew install gh gitleaks; gh auth login --hostname github.com --git-protocol https --web; gh auth setup-git --hostname github.com'
OID = re.compile(r'^[0-9a-f]{40}(?:[0-9a-f]{24})?$')
EMAIL = re.compile(r'[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})')
# Exact public npm glob deprecation notice; no arbitrary maintainer/customer
# addresses are exempted. Only the email heuristic uses this metadata handling.
GLOB_PUBLIC_DEPRECATION_SHA256 = '55485ce46ec1f7d3378548cbc9d651e489f775e5b19ce47544e7c1de8782b504'


def email_policy_text(relative, text):
    if PurePosixPath(relative).name != 'package-lock.json':
        return text
    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('Duplicate lockfile key')
            result[key] = value
        return result
    try:
        lock = json.loads(text, object_pairs_hook=unique_object)
    except ValueError:
        return text  # Malformed/ambiguous JSON receives the original full scan.
    if not isinstance(lock, dict) or lock.get('lockfileVersion') not in (2, 3) or not isinstance(lock.get('packages'), dict):
        return text
    for path, entry in lock['packages'].items():
        if not (path == 'node_modules/glob' or path.endswith('/node_modules/glob')) or not isinstance(entry, dict):
            continue
        version, notice = entry.get('version'), entry.get('deprecated')
        if not isinstance(version, str) or not re.fullmatch(r'\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?', version):
            continue
        if entry.get('resolved') != f'https://registry.npmjs.org/glob/-/glob-{version}.tgz':
            continue
        if isinstance(notice, str) and hashlib.sha256(notice.encode()).hexdigest() == GLOB_PUBLIC_DEPRECATION_SHA256:
            entry['deprecated'] = EMAIL.sub('', notice)
    # Original bytes still go through every secret/runtime-key/phone/ID check,
    # Gitleaks and Git history scan. Other fields (including email in keys) remain.
    return json.dumps(lock, ensure_ascii=False)


class SyncError(RuntimeError):
    pass


class SyncInterrupted(SyncError):
    pass


def validate_subject(subject):
    if not isinstance(subject, str) or not re.fullmatch(
            r'(?:feat|fix|refactor|perf|test|docs|ci|chore|build)\([a-z][a-z0-9-]*\): [^\r\n]+', subject):
        raise SyncError('Expected Conventional Commit type(scope): Russian description')
    description = subject.split(': ', 1)[1]
    if not re.search(r'[А-Яа-яЁё]', description) or re.search(r'\bэтап\s*\d|\bподзадач[аи]?\s*\d', description, re.I):
        raise SyncError('Commit must describe real changes in Russian, not a stage number')
    return subject


class GitHubSync:
    def __init__(self, root, logs, stop=lambda: False):
        self.root = Path(root).resolve()
        self.logs = Path(logs)
        self.state_dir = self.root / '.codex-progress/github'
        if not inside(self.root, self.logs) or self.state_dir.is_symlink():
            raise SyncError('Unsafe GitHub state/log directory')
        self.stop = stop
        self.sequence = 0
        self.env = os.environ.copy()
        # Never allow inherited GIT_* to select a different repo/index/ref/transport.
        for key in list(self.env):
            if key.startswith(('GIT_', 'GITLEAKS_')):
                del self.env[key]
        self.env.update(GIT_TERMINAL_PROMPT='0', GIT_OPTIONAL_LOCKS='0', GH_PROMPT_DISABLED='1')
        self.push_tries = 3
        self.authorized = False

    def fault(self, point):
        """No-op production seam used only by local crash-recovery tests."""

    def run(self, args, *, env=None, input=None, ok=(0,), timeout=60, record=True):
        if self.stop():
            raise SyncInterrupted('Safe stop during GitHub synchronization')
        process = subprocess.Popen(args, cwd=self.root, env=env or self.env, stdin=subprocess.PIPE if input is not None else subprocess.DEVNULL,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
        start = time.monotonic()
        payload = input
        try:
            while True:
                try:
                    out, err = process.communicate(input=payload, timeout=0.25)
                    break
                except subprocess.TimeoutExpired:
                    payload = None
                    if self.stop() or time.monotonic() - start > timeout:
                        os.killpg(process.pid, signal.SIGTERM)
                        try:
                            process.communicate(timeout=5)
                        except subprocess.TimeoutExpired:
                            os.killpg(process.pid, signal.SIGKILL)
                            process.communicate()
                        if self.stop():
                            raise SyncInterrupted('Safe stop; pending Git transaction preserved')
                        raise SyncError('Timed out: ' + args[0] + ' (transaction preserved)')
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                process.wait(timeout=5)
        if record:
            self.logs.mkdir(parents=True, exist_ok=True)
            self.sequence += 1
            # Never log blob contents, auth output, identities or token values.
            atomic(self.logs / f'command-{self.sequence:04}.json', {
                'at': stamp(), 'tool': args[0], 'operation': args[1] if len(args)>1 else '',
                'exit_code': process.returncode, 'stderr': self.redact(err.decode(errors='replace'))[:1600]})
        if process.returncode not in ok:
            raise SyncError(f'{args[0]} failed (exit {process.returncode}); see GitHub command logs. Transaction preserved.')
        return process.returncode, out

    @staticmethod
    def redact(value):
        value = re.sub(r'(?i)(https?://)[^\s/@]+:[^\s/@]+@', r'\1[redacted]@', value)
        value = re.sub(r'(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]{12,})', '[redacted]', value)
        return value

    def git(self, *args, **kwargs):
        return self.run(['git', *args], **kwargs)[1]

    def head(self):
        rc, out = self.run(['git','rev-parse','--verify','HEAD'], ok=(0,128), record=False)
        return out.decode().strip() if rc == 0 else None

    def config(self, key):
        return self.run(['git','config','--get-all',key], ok=(0,1), record=False)[1].decode().splitlines()

    def validate_remote(self, allow_add=False):
        remotes = self.git('remote', record=False).decode().splitlines()
        if 'origin' not in remotes:
            # Refuse orphaned origin settings rather than replace them.
            leftovers = self.run(['git','config','--get-regexp',r'^remote\.origin\.'], ok=(0,1), record=False)[1]
            if not allow_add or leftovers:
                raise SyncError('origin missing/conflicting. Expected ' + URL)
            self.git('remote','add','origin',URL)
        urls = self.git('remote','get-url','--all','origin',record=False).decode().splitlines()
        push_urls = self.git('remote','get-url','--push','--all','origin',record=False).decode().splitlines()
        self.validate_urls(urls, push_urls)
        if any(x.lower() in ('true','1','yes') for x in self.config('remote.origin.mirror')):
            raise SyncError('Mirror origin is forbidden')
        if self.config('push.pushOption') or self.config('remote.origin.pushoption'):
            raise SyncError('Automatic push options are forbidden')
        if self.run(['git','config','--get-regexp',r'^url\..*\.(insteadof|pushinsteadof)$'],ok=(0,1),record=False)[1]:
            raise SyncError('URL rewrite settings require manual review')

    def validate_urls(self, urls, push_urls):
        allowed = {URL, URL[:-4], 'git@github.com:' + REPOSITORY + '.git'}
        if len(urls) != 1 or len(push_urls) != 1 or urls[0] not in allowed or push_urls[0] not in allowed:
            raise SyncError('origin fetch/push URL does not match the authorized GitHub repository')

    def auth(self):
        for tool in ['gh','gitleaks']:
            if not shutil.which(tool):
                raise SyncError('Missing ' + tool + '. Run in Terminal: ' + AUTH_COMMANDS)
        try:
            self.run(['gh','auth','status','--hostname','github.com'],record=False)
        except SyncError as exc:
            raise SyncError('GitHub CLI authentication missing. Run: ' + AUTH_COMMANDS) from exc
        permission = self.run(['gh','api','repos/'+REPOSITORY,'--jq','.permissions.push'],record=False)[1].strip()
        if permission != b'true':
            raise SyncError('GitHub account has no push permission; use gh auth login (do not send tokens in chat)')
        self.run(['gitleaks','version'],record=False)

    def clean_operations(self, require_unstaged=False):
        if self.git('rev-parse','--is-shallow-repository',record=False).strip() == b'true' or self.git('for-each-ref','refs/replace',record=False):
            raise SyncError('Shallow/replace history requires manual review')
        if self.git('ls-files','--unmerged','-z',record=False):
            raise SyncError('Git conflict: unmerged index entries; resolve manually')
        for marker in ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply','BISECT_LOG']:
            path = Path(self.git('rev-parse','--git-path',marker,record=False).decode().strip())
            if not path.is_absolute():
                path = self.root / path
            if path.exists():
                raise SyncError('Git operation/conflict in progress: ' + marker)
        if require_unstaged and self.git('diff','--cached','--name-only','-z',record=False):
            raise SyncError('User-staged changes exist; the runner will not alter your index')
        # A custom filter/hook can modify verified code or publish during commit.
        hooks_path = self.config('core.hooksPath')
        if hooks_path:
            raise SyncError('Custom Git hooks require manual review; not disabled automatically')
        hook_dir = Path(self.git('rev-parse','--git-path','hooks',record=False).decode().strip())
        if not hook_dir.is_absolute():
            hook_dir = self.root / hook_dir
        if hook_dir.exists() and any(p.is_file() and os.access(p,os.X_OK) and not p.name.endswith('.sample') for p in hook_dir.iterdir()):
            raise SyncError('Active Git hook requires manual review')
        if self.run(['git','config','--get-regexp',r'^filter\.'],ok=(0,1),record=False)[1]:
            raise SyncError('Git clean/smudge filters require manual review')

    def assert_branch(self):
        branch = self.git('symbolic-ref','--quiet','HEAD',record=False).decode().strip()
        if branch != REF:
            raise SyncError('Publication is allowed ONLY from ' + BRANCH + '; main/master/detached HEAD forbidden')

    def remote_tip(self):
        raw = self.git('ls-remote','--refs','origin',REF,timeout=60).decode().strip()
        if not raw:
            return None
        fields = raw.split()
        if len(fields) != 2 or fields[1] != REF or not OID.fullmatch(fields[0]):
            raise SyncError('Unexpected remote ref response')
        return fields[0]

    def ensure_branch(self):
        current = self.git('symbolic-ref','--quiet','HEAD',record=False).decode().strip()
        if current == REF:
            if not self.head() and self.git('ls-remote','--refs','origin',timeout=60).strip():
                raise SyncError('Remote has history but local repo is unborn; reconcile manually')
            return
        rc, _ = self.run(['git','show-ref','--verify','--quiet',REF],ok=(0,1),record=False)
        if rc == 0:
            if self.git('status','--porcelain',record=False):
                raise SyncError('Development branch already exists and worktree is dirty; switch manually')
            self.git('switch',BRANCH)
        elif self.head():
            self.git('switch','-c',BRANCH)
        else:
            # Unborn branch: do not use switch --orphan (it can clear tracked files).
            if self.git('ls-remote','--refs','origin',timeout=60).strip():
                raise SyncError('Remote has history but local repo is unborn; reconcile manually, no unrelated history push')
            self.git('symbolic-ref','HEAD',REF)
        self.assert_branch()

    def check(self, prepare=False):
        if self.git('rev-parse','--show-toplevel',record=False).decode().strip() != str(self.root):
            raise SyncError('Git root mismatch')
        self.validate_remote(allow_add=prepare)
        self.auth()
        self.authorized = True
        self.clean_operations()
        if not self.config('user.name') or not self.config('user.email'):
            raise SyncError('Git identity missing: configure git user.name and user.email locally')
        if prepare:
            self.ensure_branch()
            tip = self.remote_tip()
            head = self.head()
            if tip and tip != head:
                if not head:
                    raise SyncError('Remote branch has history; local HEAD is unborn')
                self.git('fetch','--no-tags','origin',REF,timeout=60)
                code,_=self.run(['git','merge-base','--is-ancestor',tip,head],ok=(0,1),record=False)
                if code:
                    raise SyncError('Remote branch ahead/diverged; reconcile manually before development')
        self.validate_authorship_migration()
        return {'repository': REPOSITORY, 'branch': BRANCH, 'authenticated': True}

    def validate_authorship_migration(self, tip=None):
        from authorship_migration import load_active, MigrationError
        try:
            active = load_active(self)
            if active:
                tip = tip or self.remote_tip()
                if tip:
                    code, _ = self.run(['git', 'cat-file', '-e', tip+'^{commit}'], ok=(0, 128), record=False)
                    if code:
                        self.git('fetch', '--no-tags', 'origin', REF, timeout=60)
                active[0].check_heads(active[1], tip)
            return active
        except (MigrationError, OSError, ValueError, KeyError, TypeError) as exc:
            raise SyncError('Authorship attestation invalid: ' + str(exc)) from exc

    def resolve_completed_commit(self, identifier, receipt, tip=None):
        active = self.validate_authorship_migration(tip)
        if active:
            from authorship_migration import MigrationError
            try:
                return active[0].resolve(identifier, receipt, active[1])
            except MigrationError as exc:
                raise SyncError(str(exc)) from exc
        return receipt.get('commit')

    def paths(self):
        data = self.git('ls-files','--cached','--others','--exclude-standard','-z',record=False)
        return sorted(set(x.decode('utf-8') for x in data.split(b'\0') if x))

    def snapshot(self):
        digest = hashlib.sha256()
        for relative in self.paths():
            if relative == 'PROGRESS.md':
                continue  # only the runner appends its own state journal between gates
            path = self.root / relative
            if not inside(self.root,path) or path.is_symlink():
                raise SyncError('Source symlink/outside path cannot be published: ' + relative)
            if not path.exists():
                digest.update(('deleted:'+relative+'\0').encode())
            else:
                if not path.is_file():
                    raise SyncError('Submodule/special file cannot be published: '+relative)
                digest.update(relative.encode()+b'\0'+str(path.stat().st_mode & 0o777).encode()+b'\0')
                digest.update(hashlib.sha256(path.read_bytes()).digest())
        return digest.hexdigest()

    def _path_policy(self, relative):
        if re.search(r'(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{20,}|\+7\d{10})',relative):
            raise SyncError('Secret/PII-like Git filename detected (path redacted)')
        path = PurePosixPath(relative)
        parts = {p.lower() for p in path.parts}
        name = path.name.lower()
        suffix = path.suffix.lower()
        if path.is_absolute() or '..' in path.parts:
            raise SyncError('Unsafe Git path')
        if '.agents' in parts:
            from skills import SKILL_FILES
            if relative not in SKILL_FILES:
                raise SyncError('Only reviewed instruction-only project skills may be published: '+relative)
        if '.codex-progress' in parts:
            allowed = {'.codex-progress/stages.json','.codex-progress/report.schema.json',
                       '.codex-progress/tasks.json','.codex-progress/task-report.schema.json','.codex-progress/tasks/README.md',
                       '.codex-progress/skills-routing.json',
                       '.codex-progress/local-services.compose.yaml','.codex-progress/gitleaks.toml','.codex-progress/gitleaks.empty',
                       '.codex-progress/stages/README.md','.codex-progress/runs/.gitkeep',
                       '.codex-progress/automation-tests/.gitkeep'}
            if relative not in allowed:
                raise SyncError('Local automation state/logs cannot be published: '+relative)
        if name.startswith('.env') and not (name == '.env.example' or (name.startswith('.env.') and name.endswith('.example'))):
            raise SyncError('Environment file cannot be published: '+relative)
        if parts & {'node_modules','dist','build','coverage','.expo','.git','uploads','backups','logs','__pycache__','data','secrets','credentials'}:
            raise SyncError('Local data/artifact directory cannot be published: '+relative)
        if suffix in {'.db','.sqlite','.sqlite3','.dump','.backup','.bak','.log','.csv','.tsv','.pdf','.zip','.apk','.aab','.ipa','.jks','.keystore','.p12','.pfx','.pem','.key','.pyc'}:
            raise SyncError('Data/secret/build artifact cannot be published: '+relative)
        if suffix == '.sql' and not relative.startswith('services/api/prisma/migrations/'):
            raise SyncError('Only reviewed Prisma migration SQL may be published: '+relative)
        if name in {'.gitleaksignore','.gitleaks.toml'} or 'credential' in name or name in {'id_rsa','id_ed25519','.npmrc','.netrc'}:
            raise SyncError('Sensitive config/scanner bypass file: '+relative)

    def scan_content(self, relative, data):
        self._path_policy(relative)
        if len(data) > 10*1024*1024:
            raise SyncError('File exceeds publication review limit: '+relative)
        if b'\0' in data:
            # Only repo-native image/font assets; never arbitrary binaries or LFS pointers.
            allowed = PurePosixPath(relative).suffix.lower() in {'.png','.jpg','.jpeg','.gif','.webp','.ttf','.otf','.woff','.woff2'}
            signatures = [b'\x89PNG',b'\xff\xd8\xff',b'GIF8',b'RIFF',b'\x00\x01\x00\x00',b'OTTO',b'wOFF',b'wOF2']
            if not allowed or 'assets' not in PurePosixPath(relative).parts or not any(data.startswith(s) for s in signatures):
                raise SyncError('Unreviewed binary: '+relative)
        text = data.decode('utf-8',errors='replace')
        if PurePosixPath(relative).name.startswith('.env'):
            for line in text.splitlines():
                if '=' in line and not line.lstrip().startswith('#'):
                    key,value=line.split('=',1)
                    if re.search(r'(?i)password|secret|token|api.?key',key) and value.strip() and not self.placeholder(value):
                        raise SyncError('ENV template contains a literal credential (redacted): '+relative)
        patterns = [r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
                    r'\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,})',
                    r'\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}',r'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b',
                    r'(?i)(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|https?):\/\/[^\s:@/]+:([^\s@]+)@']
        for pattern in patterns:
            for match in re.finditer(pattern,text):
                value = match.group(1) if match.lastindex else match.group(0)
                if not match.lastindex or not self.placeholder(value):
                    raise SyncError('Potential secret detected (value redacted): '+relative)
        assignments = re.finditer(r'''(?ix)["']?(?:[a-z0-9_]*(?:password|passwd|api[_-]?key|secret[_-]?access[_-]?key|secret|access[_-]?token|refresh[_-]?token|auth[_-]?token))["']?\s*[:=]\s*["']([^"'\n]{6,})["']''', text)
        for match in assignments:
            if not self.placeholder(match.group(1)):
                raise SyncError('Literal credential detected (value redacted): '+relative)
        if re.search(r'\+7[\s()-]*\d(?:[\s()-]*\d){9}\b',text):
            raise SyncError('Possible real customer telephone; use generated synthetic fixtures: '+relative)
        if re.search(r'(?i)["\'](?:iin|bin|иин|бин)["\']\s*:\s*["\']?\d{12}',text):
            raise SyncError('Possible personal identifier: '+relative)
        for address in EMAIL.findall(email_policy_text(relative, text)):
            if (relative.endswith(('.json','.jsonl','.csv','.sql')) or 'fixture' in relative.lower()) and not address.endswith(('.test','.invalid','example.com','example.org')):
                raise SyncError('Possible personal dataset; use reserved synthetic domains: '+relative)
        runtime = self.root / '.codex-progress/runtime.env'
        if runtime.is_file():
            for line in runtime.read_text().splitlines():
                if '=' in line:
                    key,value = line.split('=',1)
                    if re.search('PASSWORD|SECRET|TOKEN|API_KEY',key) and len(value)>=16 and value.encode() in data:
                        raise SyncError('Local runtime secret found in Git blob (redacted): '+relative)
        if relative.startswith('.github/workflows/') and re.search(r'(?i)\b(?:deploy|deployment|publish|release)\b',text):
            raise SyncError('Deployment/publication workflow requires separate permission: '+relative)

    @staticmethod
    def placeholder(value):
        return bool(re.search(r'(?i)example|placeholder|replace.?me|change.?me|synthetic|dummy|test.only|local.only.test|\$\{|\{[A-Za-z_][A-Za-z0-9_.]*\}|process\.env|<[^>]+>',value))

    def gitleaks(self, directory, report):
        config = self.root / '.codex-progress/gitleaks.toml'
        try:
            self.run(['gitleaks','dir',str(directory),'--config',str(config),'--no-banner','--redact=100',
                      '--ignore-gitleaks-allow','--gitleaks-ignore-path',str(self.root / '.codex-progress/gitleaks.empty'),
                      '--max-target-megabytes=20','--max-decode-depth=2',
                      '--report-format=json','--report-path',str(report)],timeout=180)
        finally:
            if report.is_file():
                try:
                    findings = read_json(report) or []
                    safe = [{'rule':f.get('RuleID'),'file':f.get('File'),'line':f.get('StartLine')} for f in findings]
                    atomic(report,{'count':len(safe),'findings':safe,'values_redacted':True})
                except (ValueError,TypeError,AttributeError):
                    atomic(report,{'values_redacted':True,'error':'Scanner report could not be parsed'})

    def scan_tree(self, tree):
        destination = self.state_dir / 'scans' / tree
        if destination.is_symlink() or not inside(self.root,destination):
            raise SyncError('Unsafe scan snapshot')
        destination.mkdir(parents=True,exist_ok=True)
        entries = self.git('ls-tree','-r','-z',tree,record=False).split(b'\0')
        for entry in entries:
            if not entry:
                continue
            meta, raw_path = entry.split(b'\t',1)
            mode, kind, oid = meta.decode().split()
            relative = raw_path.decode('utf-8')
            if kind != 'blob' or mode not in ['100644','100755']:
                raise SyncError('Symlinks/submodules/special modes cannot be published: '+relative)
            data = self.git('cat-file','blob',oid,record=False)
            self.scan_content(relative,data)
            target = destination / relative
            if not inside(destination,target) or target.is_symlink():
                raise SyncError('Unsafe scan destination')
            target.parent.mkdir(parents=True,exist_ok=True)
            target.write_bytes(data)
        self.gitleaks(destination,self.state_dir/('gitleaks-'+tree+'.json'))

    def journal(self, stage):
        if not re.fullmatch(r'0[1-9](?:-0[1-4])?', stage):
            raise SyncError('Invalid publication work identifier')
        path = self.state_dir / (stage+'.json')
        if path.is_symlink():
            raise SyncError('Unsafe publication state symlink')
        if not path.exists():
            return None
        data = read_json(path)
        if data.get('stage') != stage or data.get('branch') != BRANCH or data.get('repository') != REPOSITORY:
            raise SyncError('Publication state does not match repository/stage/branch')
        if data.get('status') not in ('prepared','committed','pushed') or not re.fullmatch(r'[0-9a-f]{32}',data.get('id','')):
            raise SyncError('Corrupt publication transaction')
        for key in ['base','commit']:
            if data.get(key) is not None and not OID.fullmatch(data[key]):
                raise SyncError('Corrupt publication commit id')
        for key in ['tree','index_tree']:
            if not OID.fullmatch(data.get(key,'')):
                raise SyncError('Corrupt publication object id')
        if '-' in stage:
            if data.get('task')!=stage or data.get('parent_stage')!=stage[:2]:
                raise SyncError('Corrupt task identity in publication transaction')
            validate_subject(data.get('subject'))
        return data

    def save(self, transaction):
        atomic(self.state_dir/(transaction['stage']+'.json'),transaction)

    def index_tree(self):
        return self.git('write-tree',record=False).decode().strip()

    def check_staged_whitespace(self, env):
        # Git --check writes diagnostics to stdout, including the offending source
        # line. Store only known diagnostic headers, never that source content.
        check_env = dict(env, LC_ALL='C')
        args = ['git', 'diff', '--cached', '--check']
        code, output = self.run(args, env=check_env, ok=(0, 2))
        lines = output.decode(errors='replace').splitlines()
        migration_eof = r'services/api/prisma/migrations/[A-Za-z0-9_-]+/migration\.sql:\d+: new blank line at EOF\.'
        allowed = bool(lines) and all(re.fullmatch(migration_eof, line) for line in lines)
        exceptions = lines if code == 2 and allowed else []
        if exceptions:
            # Preserve migration bytes/Prisma checksum. All non-EOF whitespace
            # rules are checked again; EOF errors outside migrations were rejected
            # above, before this command-scoped override (no Git config writes).
            code, output = self.run(['git', '-c', 'core.whitespace=-blank-at-eof',
                'diff', '--cached', '--check'], env=check_env, ok=(0, 2))
            lines = output.decode(errors='replace').splitlines()
        diagnostics = []
        for line in lines:
            if line.startswith('+'):
                continue
            match = re.fullmatch(r'(.+):(\d+): (trailing whitespace\.|new blank line at EOF\.|space before tab in indent\.|indent with spaces\.|tab in indent\.)', line)
            if match:
                path, number, reason = match.groups()
                try:
                    self._path_policy(path)
                except SyncError:
                    path = '[path redacted]'
                diagnostics.append(f'{path}:{number}: {reason}')
        self.logs.mkdir(parents=True, exist_ok=True)
        atomic(self.logs/'whitespace-review.json', {'passed': code == 0,
            'migration_eof_only': exceptions, 'diagnostics': diagnostics, 'source_lines_omitted': True})
        if code:
            detail = diagnostics[0] if diagnostics else 'see GitHub command logs'
            raise SyncError('Git whitespace check failed: ' + detail + '; see whitespace-review.json. No commit/push.')
        return exceptions

    def make_intent(self, stage, evidence, snapshot):
        subject = stage.get('commit', 'chore(project): ' + stage['title'].lower())
        validate_subject(subject)
        self.clean_operations(require_unstaged=True)
        if self.snapshot() != snapshot:
            raise SyncError('Source changed since successful verification; no commit/push')
        self.state_dir.mkdir(parents=True,exist_ok=True)
        index_path = self.state_dir/(stage['id']+'.index')
        if index_path.is_symlink():
            raise SyncError('Unsafe temporary index symlink')
        env = dict(self.env,GIT_INDEX_FILE=str(index_path))
        base = self.head()
        self.git('read-tree',*([base] if base else ['--empty']),env=env)
        self.git('add','-A','--','.',env=env)
        whitespace_exceptions = self.check_staged_whitespace(env)
        tree = self.git('write-tree',env=env,record=False).decode().strip()
        if stage.get('parent_stage') and base:
            changed = self.git('diff', '--cached', '--name-only', base, env=env, record=False).decode().splitlines()
            if not any(p != 'PROGRESS.md' for p in changed):
                raise SyncError('No verified source changes for task; refusing a duplicate/empty feature commit')
        self.scan_tree(tree)
        atomic(self.state_dir/(stage['id']+'-diff-review.json'), {
            'at':stamp(),'base':base,'tree':tree,'whitespace_check':'passed','secret_scan':'passed',
            'whitespace_exceptions':whitespace_exceptions,
            'diff_stat':self.git('diff','--cached','--stat',env=env,record=False).decode()})
        tx = {'stage':stage['id'],'title':stage['title'],'subject':subject,
              'parent_stage':stage.get('parent_stage',stage['id']),
              'task':stage['id'] if stage.get('parent_stage') else None,
              'repository':REPOSITORY,'branch':BRANCH,
              'id':uuid.uuid4().hex,'status':'prepared','base':base,'tree':tree,
              'index_tree':self.index_tree(),'snapshot':snapshot,'evidence':evidence,
              'date':dt.datetime.now(dt.timezone.utc).isoformat(),'commit':None,'remote_confirmed':False}
        self.save(tx)
        self.fault('after_intent')
        return tx

    def ensure_commit(self, tx):
        self.assert_branch()
        head = self.head()
        trailer = 'UstaDesk-Transaction: '+tx['id']
        if tx['commit'] is None and head != tx['base']:
            message = self.git('show','-s','--format=%B',head,record=False).decode()
            tree = self.git('show','-s','--format=%T',head,record=False).decode().strip()
            parents = self.git('show','-s','--format=%P',head,record=False).decode().strip()
            if trailer not in message.splitlines() or tree != tx['tree'] or parents != (tx['base'] or ''):
                raise SyncError('Branch changed during transaction; no duplicate commit or automatic merge')
            tx['commit'] = head
            tx['status'] = 'committed'
            self.save(tx)
        if tx['commit'] is None:
            if self.index_tree() != tx['index_tree']:
                raise SyncError('User index changed after intent; no commit created, staged files preserved')
            if self.snapshot() != tx['snapshot']:
                raise SyncError('Uncommitted source differs from verified snapshot')
            index = self.state_dir/(tx['stage']+'.index')
            env = dict(self.env,GIT_INDEX_FILE=str(index),GIT_AUTHOR_DATE=tx['date'],GIT_COMMITTER_DATE=tx['date'])
            # Reconstruct the isolated index from the durable, scanned tree on every retry.
            self.git('read-tree',tx['tree'],env=env)
            self.scan_tree(tx['tree'])
            # Prepared transactions from version 1 keep their original message.
            # Never amend/recreate an already committed transaction on migration.
            subject = tx.get('subject', f"UstaDesk: этап {tx['stage']} — {tx['title']}")
            if 'subject' in tx:
                validate_subject(subject)
            task_trailer = ('UstaDesk-Task: '+tx['task']+'\n') if tx.get('task') else ''
            message = f"{subject}\n\nUstaDesk-Stage: {tx.get('parent_stage',tx['stage'])}\n{task_trailer}{trailer}\n"
            message_path = self.state_dir/(tx['stage']+'-message.txt')
            message_path.write_text(message)
            self.git('commit','--allow-empty','-F',str(message_path),env=env)
            self.fault('after_commit')
            tx['commit'] = self.head()
            tx['status'] = 'committed'
            self.save(tx)
        if self.head() != tx['commit']:
            raise SyncError('HEAD moved after stage commit; inspect manually')
        actual_tree = self.git('show','-s','--format=%T',tx['commit'],record=False).decode().strip()
        actual_parents = self.git('show','-s','--format=%P',tx['commit'],record=False).decode().strip()
        if actual_tree != tx['tree'] or actual_parents != (tx['base'] or ''):
            raise SyncError('Commit does not match the verified tree/base; no push')
        if tx.get('task'):
            body = self.git('show','-s','--format=%B',tx['commit'],record=False).decode()
            if body.splitlines()[0]!=tx['subject'] or any(line not in body.splitlines() for line in [
                    'UstaDesk-Stage: '+tx['parent_stage'], 'UstaDesk-Task: '+tx['task'], trailer]):
                raise SyncError('Commit subject/task identity differs from verified transaction; no push')
        current_index = self.index_tree()
        if current_index not in [tx['index_tree'],tx['tree']]:
            raise SyncError('User index changed during publication; preserved without reset')
        # Only index metadata changes; working files are never checked out or reset.
        self.git('read-tree',tx['tree'])
        self.fault('after_index')
        return tx['commit']

    def publish(self, tx):
        sha = tx['commit']
        last_error = None
        for attempt in range(self.push_tries):
            try:
                self.validate_remote()
                self.assert_branch()
                self.clean_operations()
                if self.head() != sha:
                    raise SyncError('HEAD differs from pending commit')
                tip = self.remote_tip()
                self.validate_authorship_migration(tip)
                if tip and tip != sha:
                    self.git('fetch','--no-tags','origin',REF,timeout=60)
                    code,_ = self.run(['git','merge-base','--is-ancestor',tip,sha],ok=(0,1),record=False)
                    if code:
                        raise SyncError('Remote branch diverged/advanced; automatic merge/force is forbidden')
                commits = self.git('rev-list',sha,*( ['^'+tip] if tip else []),record=False).decode().splitlines()
                # Also rescan the pending tree when remote already accepted a lost-response push.
                for commit in commits:
                    self.scan_content('docs/git-message.txt',self.git('show','-s','--format=%B',commit,record=False))
                trees = {tx['tree']}
                trees.update(self.git('show','-s','--format=%T',c,record=False).decode().strip() for c in commits)
                for tree in trees:
                    self.scan_tree(tree)
                self.fault('before_push')
                if tip != sha:
                    self.git('push','--porcelain','--no-follow-tags','--recurse-submodules=no','origin',sha+':'+REF,timeout=90)
                    self.fault('after_push')
                if self.remote_tip() != sha:
                    raise SyncError('Remote did not confirm the exact commit; stage stays pending')
                self.fault('after_remote_confirmation')
                tx.update(status='pushed',remote_confirmed=True,confirmed_at=stamp())
                self.save(tx)
                return {'commit':sha,'branch':BRANCH,'remote_confirmed':True}
            except SyncInterrupted:
                raise
            except SyncError as exc:
                last_error = exc
                # Conflicts, source/security/config failures must never be retried blindly.
                if not str(exc).startswith(('git failed','Timed out','Remote did not confirm')):
                    break
                if attempt+1 < self.push_tries:
                    deadline=time.monotonic()+2*(attempt+1)
                    while time.monotonic()<deadline:
                        if self.stop():
                            raise SyncInterrupted('Stopped during push retry')
                        time.sleep(.1)
        raise SyncError(str(last_error)+'; local commit retained, retry run to synchronize it first')

    def reverify_if_uncommitted(self, stage, snapshot):
        if self.snapshot() == snapshot:
            return False
        tx = self.journal(stage)
        if tx and (tx['commit'] is not None or self.head() != tx['base']):
            return False  # recover/push the existing immutable commit before any new work
        if tx:
            history = self.state_dir / 'superseded'
            history.mkdir(exist_ok=True)
            (self.state_dir/(stage+'.json')).rename(history/(stage+'-'+tx['id']+'.json'))
        return True

    def synchronize(self, stage, evidence, snapshot):
        if not self.authorized:
            self.auth()
            self.authorized = True
        self.validate_remote()
        self.assert_branch()
        tx = self.journal(stage['id'])
        if tx is None:
            tx = self.make_intent(stage,evidence,snapshot)
        elif tx['evidence'] != evidence or tx['snapshot'] != snapshot:
            raise SyncError('Stage evidence/snapshot differs from the durable transaction')
        self.ensure_commit(tx)
        return self.publish(tx)

    def confirm_completed(self, stage, receipt):
        sha=receipt.get('commit','')
        if not OID.fullmatch(sha) or receipt.get('branch')!=BRANCH or receipt.get('remote_confirmed') is not True:
            raise SyncError('Completed stage has no verified GitHub receipt')
        self.assert_branch()
        self.validate_remote()
        tip=self.remote_tip()
        if not tip:
            raise SyncError('Development branch is missing on GitHub')
        sha = self.resolve_completed_commit(stage['id'], receipt, tip)
        if tip != sha:
            self.git('fetch','--no-tags','origin',REF,timeout=60)
            code,_=self.run(['git','merge-base','--is-ancestor',sha,tip],ok=(0,1),record=False)
            if code:
                raise SyncError('Completed commit no longer belongs to remote history')
        return True
