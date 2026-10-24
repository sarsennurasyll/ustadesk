"""Explicit local authorship attestation; never publishes or rewrites a Git ref.

Original task journals/evidence remain immutable. Only an independently verified
identity-only commit map may resolve their receipts after an authorized rewrite.
"""
from __future__ import annotations
import argparse
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from runner import atomic, inside, read_json

OID = re.compile(r'^[0-9a-f]{40}$')
DIGEST = re.compile(r'^[0-9a-f]{64}$')


class MigrationError(RuntimeError):
    pass


def safe(root, path):
    path = Path(path)
    if not inside(root, path):
        raise MigrationError('Authorship path outside repository')
    for item in [path, *path.parents]:
        if item.is_symlink():
            raise MigrationError('Authorship symlink forbidden')
        if item == root:
            break
    return path


def digest(path):
    value = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(block)
    return value.hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def raw(sync, *args, ok=(0,)):
    return sync.run(['git', '--no-replace-objects', *args], ok=ok, record=False)[1]


def commit(sync, sha):
    if not OID.fullmatch(sha):
        raise MigrationError('Invalid authorship commit ID')
    value = raw(sync, 'cat-file', 'commit', sha)
    actual = hashlib.sha1(b'commit ' + str(len(value)).encode() + b'\0' + value).hexdigest()
    if actual != sha:
        raise MigrationError('Git commit object hash mismatch')
    return value


def verify_graph(original, corrected, manifest):
    for repo in [original, corrected]:
        grafts = Path(raw(repo, 'rev-parse', '--git-path', 'info/grafts').decode().strip())
        if not grafts.is_absolute():
            grafts = repo.root/grafts
        if grafts.exists() and grafts.stat().st_size:
            raise MigrationError('Git grafts are forbidden for authorship verification')
    pairs = manifest['commits']
    if not pairs or any(set(p) != {'old', 'new'} or not all(OID.fullmatch(v) for v in p.values()) for p in pairs):
        raise MigrationError('Malformed authorship mapping')
    mapping = {p['old']: p['new'] for p in pairs}
    if len(mapping) != len(pairs) or len(set(mapping.values())) != len(pairs):
        raise MigrationError('Authorship map is not bijective')
    for repo, label in [(original, 'old'), (corrected, 'new')]:
        order = raw(repo, 'rev-list', '--reverse', '--topo-order', manifest[label + '_head']).decode().splitlines()
        if order != [p[label] for p in pairs]:
            raise MigrationError('Authorship map does not cover the complete ordered history')
    identity = manifest['identity']
    if set(identity) != {'old_name', 'old_email', 'new_name', 'new_email'} or any(
            not isinstance(v, str) or not v or any(c in v for c in '\n\r<>\0') for v in identity.values()):
        raise MigrationError('Invalid authorship identity')
    before = (identity['old_name'] + ' <' + identity['old_email'] + '> ').encode()
    after = (identity['new_name'] + ' <' + identity['new_email'] + '> ').encode()
    if before == after:
        raise MigrationError('Authorship identities must differ')
    changed = 0
    for old, new in mapping.items():
        source = commit(original, old)
        headers, message = source.split(b'\n\n', 1)
        expected = []
        for line in headers.splitlines():
            if line.startswith(b'parent '):
                parent = line.split()[1].decode()
                if parent not in mapping:
                    raise MigrationError('Unmapped authorship parent')
                line = b'parent ' + mapping[parent].encode()
            for role in [b'author ', b'committer ']:
                if line.startswith(role + before):
                    line = role + after + line[len(role + before):]
                    changed += 1
            expected.append(line)
        if b'\n'.join(expected) + b'\n\n' + message != commit(corrected, new):
            raise MigrationError('Rewrite changes more than approved identity/parents')
    if not changed:
        raise MigrationError('No approved authorship correction found')
    tree = raw(original, 'show', '-s', '--format=%T', manifest['old_head']).decode().strip()
    if tree != manifest['tree'] or raw(corrected, 'show', '-s', '--format=%T', manifest['new_head']).decode().strip() != tree:
        raise MigrationError('Authorship final tree mismatch')
    return mapping


def collect_bindings(sync, mapping):
    """Bind completed records and their real JSON gate evidence, never regenerate it."""
    root = sync.root
    bindings, receipts = {}, {}
    def bind(path):
        path = safe(root, path)
        if not path.is_file():
            raise MigrationError('Missing original authorship evidence: ' + str(path.relative_to(root)))
        bindings[str(path.relative_to(root))] = digest(path)
    manifest_path = root / '.codex-progress/tasks.json'
    bind(manifest_path)
    tasks = read_json(manifest_path).get('tasks', [])
    if not tasks:
        raise MigrationError('Missing task manifest for authorship migration')
    expected_tasks = {t['id'] for t in tasks}
    actual_tasks = {p.stem for p in (root / '.codex-progress/tasks').glob('??-??.json')}
    if expected_tasks != actual_tasks:
        raise MigrationError('Missing/extra task states in authorship migration')
    for path in sorted((root / '.codex-progress/github').glob('*.json')):
        if re.fullmatch(r'0[1-9](?:-0[1-4])?\.json', path.name):
            tx = sync.journal(path.stem)
            if tx['status'] != 'pushed' or tx['commit'] not in mapping or tx.get('remote_confirmed') is not True:
                raise MigrationError('Pending/unconfirmed transaction forbids authorship migration')
            obj = commit(sync, tx['commit'])
            headers, message = obj.split(b'\n\n', 1)
            parents = [line.split()[1].decode() for line in headers.splitlines() if line.startswith(b'parent ')]
            if parents != ([tx['base']] if tx['base'] else []) or b'tree ' + tx['tree'].encode() not in headers.splitlines():
                raise MigrationError('Transaction tree/base does not match original commit')
            if ('UstaDesk-Transaction: ' + tx['id']).encode() not in message.splitlines():
                raise MigrationError('Original transaction trailer missing')
            if tx.get('task') and (message.splitlines()[0].decode() != tx['subject'] or any(
                    line.encode() not in message.splitlines() for line in [
                        'UstaDesk-Task: '+tx['task'], 'UstaDesk-Stage: '+tx['parent_stage']])):
                raise MigrationError('Original task/subject trailers mismatch')
            bind(path)
    for folder, pattern in [('tasks', '??-??.json'), ('stages', '??.json')]:
        for path in sorted((root / '.codex-progress' / folder).glob(pattern)):
            bind(path)
            state = read_json(path)
            receipt = state.get('github', {})
            sha = receipt.get('commit')
            if state.get('status') != 'completed' or sha not in mapping or receipt.get('remote_confirmed') is not True:
                raise MigrationError('Only completed, confirmed states may be migrated')
            if receipt.get('branch') != manifest_branch():
                raise MigrationError('Original receipt branch mismatch')
            if folder == 'tasks':
                tx = sync.journal(path.stem)
                if tx is None or tx['commit'] != sha or tx['evidence'] != state.get('evidence'):
                    raise MigrationError('Original task receipt/journal mismatch')
            evidence = safe(root, root / state.get('evidence', ''))
            if not inside(root / '.codex-progress/runs', evidence):
                raise MigrationError('Unsafe original evidence directory')
            for required in ['report.json', 'exit.json', 'verification/result.json']:
                bind(evidence / required)
            if read_json(evidence/'exit.json').get('codex_exit') != 0 or read_json(evidence/'verification/result.json').get('passed') is not True:
                raise MigrationError('Original completion gates did not pass')
            for file in evidence.rglob('*.json'):
                bind(file)
            receipts[path.stem] = {'path': str(path.relative_to(root)), 'receipt': receipt}
    return dict(sorted(bindings.items())), receipts


def manifest_branch():
    from github_sync import BRANCH
    return BRANCH


class Attestation:
    def __init__(self, sync, package):
        self.sync = sync
        self.package = safe(sync.root, package)
        self.manifest_path = safe(sync.root, self.package/'manifest.json')
        self.manifest = read_json(self.manifest_path)
        self.id = hashlib.sha256(canonical(self.manifest)).hexdigest()
        m = self.manifest
        from github_sync import BRANCH, REPOSITORY
        if set(m) != {'version', 'kind', 'repository', 'branch', 'old_head', 'new_head', 'tree', 'identity', 'commits', 'bindings', 'receipts', 'bundle_sha256'} or m['version'] != 1 or m['kind'] != 'authorship-only' or m['repository'] != REPOSITORY or m['branch'] != BRANCH:
            raise MigrationError('Unsupported authorship attestation')
        if not all(OID.fullmatch(m[k]) for k in ['old_head', 'new_head', 'tree']) or not DIGEST.fullmatch(m['bundle_sha256']):
            raise MigrationError('Malformed authorship anchors')
        self.stats = {}
        self.graph_verified = False
        self.validate_files()

    def validate_files(self):
        if hashlib.sha256(canonical(read_json(self.manifest_path))).hexdigest() != self.id:
            raise MigrationError('Authorship manifest changed')
        targets = {str(self.package.relative_to(self.sync.root)/'original.bundle'): self.manifest['bundle_sha256'], **self.manifest['bindings']}
        for relative, expected in targets.items():
            if not isinstance(relative, str) or Path(relative).is_absolute() or '..' in Path(relative).parts or not DIGEST.fullmatch(expected):
                raise MigrationError('Unsafe authorship evidence binding')
            file = safe(self.sync.root, self.sync.root/relative)
            stat = file.stat()
            key = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
            if self.stats.get(relative) != key:
                if digest(file) != expected:
                    raise MigrationError('Original authorship evidence changed: ' + relative)
                self.stats[relative] = key

    def validate_graph(self):
        self.validate_files()
        if not self.graph_verified:
            self.mapping = verify_graph(self.sync, self.sync, self.manifest)
            bindings, receipts = collect_bindings(self.sync, self.mapping)
            if bindings != self.manifest['bindings'] or receipts != self.manifest['receipts']:
                raise MigrationError('Authorship manifest omits or forges original evidence')
            self.graph_verified = True

    def check_heads(self, mode, tip):
        self.validate_files()
        anchor = self.manifest['new_head' if mode == 'corrected' else 'old_head']
        other = self.manifest['old_head' if mode == 'corrected' else 'new_head']
        for head in [self.sync.head(), tip]:
            if not head or not OID.fullmatch(head):
                raise MigrationError('Missing authorship local/remote HEAD')
            rc, _ = self.sync.run(['git', '--no-replace-objects', 'merge-base', '--is-ancestor', anchor, head], ok=(0, 1, 128), record=False)
            if rc:
                raise MigrationError('Authorship mode does not match local/remote history; stop before development')
            rc, _ = self.sync.run(['git', '--no-replace-objects', 'merge-base', '--is-ancestor', other, head], ok=(0, 1, 128), record=False)
            if not rc:
                raise MigrationError('Mixed original/corrected history is forbidden')
        self.validate_graph()

    def resolve(self, identifier, receipt, mode):
        if mode == 'original' or receipt.get('commit') not in self.mapping:
            return receipt.get('commit')
        binding = self.manifest['receipts'].get(identifier)
        if not binding or binding['receipt'] != receipt:
            raise MigrationError('Receipt is not bound to the authorship attestation')
        return self.mapping[receipt['commit']]


def registry(root):
    return safe(root, root/'.codex-progress/github/history-migrations')


def load_active(sync):
    directory = registry(sync.root)
    pointer = safe(sync.root, directory/'active.json')
    if not pointer.exists():
        return None
    data = read_json(pointer)
    if set(data) != {'version', 'id', 'mode'} or data['version'] != 1 or not DIGEST.fullmatch(data['id']) or data['mode'] not in ['original', 'corrected']:
        raise MigrationError('Invalid active authorship pointer')
    cached = getattr(sync, '_authorship_cache', None)
    if cached is None or cached.id != data['id']:
        cached = Attestation(sync, directory/'packages'/data['id'])
        if cached.id != data['id']:
            raise MigrationError('Authorship package ID mismatch')
        sync._authorship_cache = cached
    cached.validate_files()
    return cached, data['mode']


def prepare(sync, candidate, output, identity):
    from github_sync import GitHubSync, BRANCH, REPOSITORY, REF
    sync.assert_branch()
    candidate, output = safe(sync.root, candidate), safe(sync.root, output)
    corrected = GitHubSync(candidate, candidate/'.codex-progress/tmp/authorship-validation')
    corrected.assert_branch()
    if corrected.git('status', '--porcelain', record=False).strip():
        raise MigrationError('Candidate must be a clean isolated clone')
    old, new = sync.head(), corrected.head()
    old_ids = raw(sync, 'rev-list', '--reverse', '--topo-order', old).decode().splitlines()
    new_ids = raw(corrected, 'rev-list', '--reverse', '--topo-order', new).decode().splitlines()
    if len(old_ids) != len(new_ids):
        raise MigrationError('Authorship commit count changed')
    m = dict(version=1, kind='authorship-only', repository=REPOSITORY, branch=BRANCH,
             old_head=old, new_head=new, tree=raw(sync, 'show', '-s', '--format=%T', old).decode().strip(),
             identity=identity, commits=[{'old': a, 'new': b} for a, b in zip(old_ids, new_ids)])
    mapping = verify_graph(sync, corrected, m)
    m['bindings'], m['receipts'] = collect_bindings(sync, mapping)
    if output.exists():
        existing = Attestation(sync, output)
        if any(existing.manifest[k] != v for k, v in m.items()):
            raise MigrationError('Output already holds a different authorship package')
        return existing.id
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='authorship-', dir=output.parent) as name:
        staging = Path(name)/'package'; staging.mkdir(mode=0o700)
        sync.git('bundle', 'create', str(staging/'original.bundle'), REF, record=False)
        sync.git('bundle', 'verify', str(staging/'original.bundle'), record=False)
        m['bundle_sha256'] = digest(staging/'original.bundle')
        atomic(staging/'manifest.json', m)
        os.rename(staging, output)
    return hashlib.sha256(canonical(m)).hexdigest()


def transition(sync, package, mode, fault=lambda point: None):
    """Two idempotent local steps; pointer is always written last. No push/ref rewrite."""
    if mode not in ['original', 'corrected']:
        raise MigrationError('Invalid authorship transition mode')
    sync.assert_branch(); sync.validate_remote()
    attestation = Attestation(sync, package)
    pointer = registry(sync.root)/'active.json'
    if mode == 'original' and not pointer.exists():
        raise MigrationError('No registered authorship migration to roll back')
    if pointer.exists():
        existing, _ = load_active(sync)
        if existing.id != attestation.id:
            raise MigrationError('Another authorship migration is already registered')
    # Retain original objects under a NEW archival ref. Never move/delete an existing ref.
    archive = 'refs/ustadesk-authorship-backup/' + attestation.id
    rc, value = sync.run(['git', 'rev-parse', '--verify', archive], ok=(0, 128), record=False)
    if not rc and value.decode().strip() != attestation.manifest['old_head']:
        raise MigrationError('Original authorship archive ref conflicts')
    if rc:
        sync.git('fetch', '--no-tags', str(attestation.package/'original.bundle'),
                 'refs/heads/' + manifest_branch() + ':' + archive, record=False)
    fault('after_archive')
    tip = sync.remote_tip()
    if tip:
        sync.git('fetch', '--no-tags', 'origin', 'refs/heads/' + manifest_branch(), record=False)
    attestation.check_heads(mode, tip)
    destination = registry(sync.root)/'packages'/attestation.id
    if destination.exists():
        if Attestation(sync, destination).id != attestation.id:
            raise MigrationError('Existing authorship package conflicts')
    else:
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='package-', dir=destination.parent) as name:
            staging = Path(name)/'saved'; shutil.copytree(attestation.package, staging)
            Attestation(sync, staging).validate_files()
            os.rename(staging, destination)
    fault('after_package')
    # Recheck history immediately before activation; a lost process cannot expose a partial manifest.
    attestation.check_heads(mode, sync.remote_tip())
    atomic(pointer, {'version': 1, 'id': attestation.id, 'mode': mode})
    fault('after_pointer')
    return attestation.id


@contextlib.contextmanager
def maintenance_lock(root):
    path = safe(root, root/'.codex-progress/run.lock')
    with path.open('a+') as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise MigrationError('Runner is active; authorship maintenance refused') from exc
        yield


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[2])
    commands = parser.add_subparsers(dest='command', required=True)
    prep = commands.add_parser('prepare')
    prep.add_argument('--candidate', type=Path, required=True); prep.add_argument('--output', type=Path, required=True)
    for key in ['old-name', 'old-email', 'new-name', 'new-email']:
        prep.add_argument('--'+key, required=True)
    for command in ['activate', 'rollback']:
        commands.add_parser(command).add_argument('--package', type=Path, required=True)
    commands.add_parser('status')
    args = parser.parse_args(argv)
    from github_sync import GitHubSync
    root = args.root.resolve()
    from runner import root_check
    root_check(root)
    sync = GitHubSync(root, root/'.codex-progress/tmp/authorship-maintenance-logs')
    if args.command == 'status':
        active = load_active(sync)
        print(json.dumps({'registered': bool(active), 'id': active[0].id if active else None,
                          'mode': active[1] if active else None}))
        return 0
    with maintenance_lock(root):
        if args.command == 'prepare':
            identity = {key: getattr(args, key) for key in ['old_name', 'old_email', 'new_name', 'new_email']}
            result = prepare(sync, args.candidate.resolve(), args.output.resolve(), identity)
        else:
            result = transition(sync, args.package.resolve(), 'corrected' if args.command == 'activate' else 'original')
    print('PASS: local authorship ' + args.command + '; package=' + result + '; no publication')
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, ValueError, KeyError, TypeError) as exc:
        print('Authorship maintenance stopped: ' + str(exc))
        raise SystemExit(2)
