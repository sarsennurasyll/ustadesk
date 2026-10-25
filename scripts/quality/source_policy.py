"""Read-only Git/content/secret checks extracted from the retired publisher.

This module never stages, commits, pushes, modifies refs or writes transactions.
"""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import signal
import subprocess
import time
from common import atomic, inside, read_json, stamp

REPOSITORY = 'sarsennurasyll/ustadesk'
URL = 'https://github.com/' + REPOSITORY + '.git'
BRANCH = 'codex/ustadesk-development'
REF = 'refs/heads/' + BRANCH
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


class SourcePolicy:
    def __init__(self, root, logs, stop=lambda: False):
        self.root, self.logs = Path(root).resolve(), Path(logs).resolve()
        if not inside(self.root / '.local', self.logs):
            raise SyncError('Quality evidence must be inside .local')
        self.stop, self.sequence = stop, 0
        self.env = {k:v for k,v in os.environ.items() if not k.startswith(('GIT_', 'GITLEAKS_'))}

    def run(self, args, *, env=None, input=None, ok=(0,), timeout=60, record=True):
        if self.stop():
            raise SyncInterrupted('Safe stop during quality check')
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
                            raise SyncInterrupted('Safe stop; no Git mutation performed')
                        raise SyncError('Timed out: ' + args[0] + ' (no Git mutation performed)')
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
            raise SyncError(f'{args[0]} failed (exit {process.returncode}); see quality command logs. No Git mutation performed.')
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

    def validate_remote(self):
        remotes = self.git('remote', record=False).decode().splitlines()
        if 'origin' not in remotes:
            raise SyncError('origin missing; configure the authorized repository manually')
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
            raise SyncError('User-staged changes exist; the check will not alter your index')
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
        if parts & {'.codex-progress', '.local'}:
            raise SyncError('Private runtime/evidence cannot be published: '+relative)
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
        runtime = self.root / '.local/runtime.env'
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
        config = self.root / 'infrastructure/security/gitleaks.toml'
        try:
            self.run(['gitleaks','dir',str(directory),'--config',str(config),'--no-banner','--redact=100',
                      '--ignore-gitleaks-allow','--gitleaks-ignore-path',str(self.root / 'infrastructure/security/gitleaks.empty'),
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
            detail = diagnostics[0] if diagnostics else 'see quality command logs'
            raise SyncError('Git whitespace check failed: ' + detail + '; see whitespace-review.json. No commit/push.')
        return exceptions

    def scan_index(self, run_gitleaks=True):
        """Check exact staged blobs, including files ignored in the working tree.

        Path/mode rules cover the whole index; content/PII rules cover changed
        blobs. Full-index Gitleaks still sees every original byte. Previously
        reviewed documents are not newly introduced customer datasets.
        """
        changed = set(self.git('diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z', record=False).split(b'\0'))
        destination = self.logs / ('index-source-' + str(time.time_ns()))
        destination.mkdir(parents=True, mode=0o700)
        checked = 0
        for row in self.git('ls-files', '--stage', '-z', record=False).split(b'\0'):
            if not row:
                continue
            meta, raw_path = row.split(b'\t', 1)
            mode, oid, stage = meta.decode().split()
            relative = raw_path.decode('utf-8')
            self._path_policy(relative)
            if mode not in ('100644', '100755') or stage != '0':
                raise SyncError('Symlink/submodule/conflict cannot be published: ' + relative)
            data = self.git('cat-file', 'blob', oid, record=False)
            if raw_path in changed:
                self.scan_content(relative, data)
                checked += 1
            target = destination / relative
            if not inside(destination, target) or target.is_symlink():
                raise SyncError('Unsafe staged snapshot path')
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        if run_gitleaks:
            self.gitleaks(destination, self.logs / 'gitleaks-index.json')
        return {'changed_blobs_checked': checked, 'snapshot': str(destination), 'gitleaks': run_gitleaks}

    def scan_history(self, base):
        """Content policy for EVERY newly introduced blob since a confirmed base.

        Detects sensitive ancestors even when removed from the current tree.
        Does not create/rewrite objects, commits, receipts or remote refs.
        """
        if not OID.fullmatch(base):
            raise SyncError('History base must be a verified full commit SHA')
        self.git('merge-base', '--is-ancestor', base, 'HEAD', record=False)
        checked = set()
        commits = self.git('rev-list', base + '..HEAD', record=False).decode().splitlines()
        for commit in commits:
            for row in self.git('ls-tree', '-r', '-z', commit, record=False).split(b'\0'):
                if not row:
                    continue
                meta, raw_path = row.split(b'\t', 1)
                mode, kind, oid = meta.decode().split()
                relative = raw_path.decode('utf-8')
                if (relative, oid) in checked:
                    continue
                # Compare the original base object, not just the preceding commit.
                original = self.git('ls-tree', '-z', base, '--', relative, record=False)
                if original and original.split(b'\t', 1)[0].split()[-1].decode() == oid:
                    continue
                if kind != 'blob' or mode not in ('100644', '100755'):
                    raise SyncError('Unsafe history mode: ' + relative)
                self.scan_content(relative, self.git('cat-file', 'blob', oid, record=False))
                checked.add((relative, oid))
        return {'commits': len(commits), 'blobs_checked': len(checked)}

    def gitleaks_history(self):
        self.run(['gitleaks', 'git', str(self.root), '--config',
            str(self.root / 'infrastructure/security/gitleaks.toml'), '--no-banner', '--redact=100',
            '--ignore-gitleaks-allow', '--gitleaks-ignore-path',
            str(self.root / 'infrastructure/security/gitleaks.empty'), '--max-decode-depth=2',
            '--log-opts=--all'], timeout=300)

    def assert_identity(self):
        expected = 'NURASSYL SARSEN <sarsennurasyll@gmail.com>'
        for kind in ('GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'):
            value = self.git('var', kind, record=False).decode().strip().rsplit(' ', 2)[0]
            if value != expected:
                raise SyncError('Unexpected Git author/committer; configure project identity')


def main():
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', help='Confirmed remote full commit SHA; default: read authorized remote tip')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    logs = root / '.local/quality' / ('source-' + str(time.time_ns()))
    check = SourcePolicy(root, logs)
    try:
        check.clean_operations()
        check.assert_branch()
        check.assert_identity()
        check.validate_remote()
        base = args.base or check.remote_tip()
        if not base:
            raise SyncError('Remote branch must already exist; manual review required')
        check.check_staged_whitespace(check.env)
        history = check.scan_history(base)
        index = check.scan_index()
        check.gitleaks_history()
        atomic(logs / 'source-check.json', {'passed': True, 'base': base, 'history': history, 'index': index})
        print('PASS: staged source/content/PII, history, Gitleaks and Git safety; evidence:', logs)
        return 0
    except (RuntimeError, OSError, subprocess.SubprocessError) as exc:
        atomic(logs / 'source-check.json', {'passed': False, 'reason': str(exc)})
        print('FAIL:', str(exc), 'evidence:', logs)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
