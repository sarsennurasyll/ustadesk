"""Recheck a completed implementation before first publication; no model or push."""
import argparse
import hashlib
from pathlib import Path
import shutil
import signal
import subprocess
import sys
from runner import Pipeline, Stopped, atomic, capture, inside, read_json, root_check, sandbox_style_from_help, state_for
from tasks import TaskPipeline, tasks_for


def reverify_pending(pipeline, identifier):
    task = pipeline.task_map.get(identifier)
    if task is None:
        raise RuntimeError('Unknown task identifier')
    Pipeline.acquire(pipeline, publish_latest=False)
    previous = {}
    pipeline.current_stage = identifier
    def stop(signum, frame):
        pipeline.stop = True
    try:
        for sig in [signal.SIGINT, signal.SIGTERM]:
            previous[sig] = signal.signal(sig, stop)
        state = state_for(pipeline.root, identifier)
        if state['status'] not in ('verified', 'sync_pending', 'blocked'):
            raise RuntimeError('Only verified/sync_pending/blocked tasks may be rechecked')
        pipeline.dependencies(task)
        pipeline.github = pipeline.make_github()
        pipeline.github.assert_branch()
        if pipeline.github.journal(identifier) is not None:
            raise RuntimeError('Existing publication transaction must use its original commit/recovery; journal preserved')
        dependency = task['depends_on'][-1] if task['depends_on'] else None
        expected_head = pipeline.github.resolve_completed_commit(dependency, state_for(pipeline.root, dependency).get('github', {})) if dependency else None
        if pipeline.github.head() != expected_head:
            raise RuntimeError('HEAD differs from the confirmed dependency; refusing a duplicate or unrelated commit')
        original = pipeline.root / state['evidence']
        blocked = state['status'] == 'blocked'
        if blocked:
            if not inside(pipeline.root / '.codex-progress/runs', original):
                raise RuntimeError('Unsafe original task evidence')
            report = pipeline.validate_report(original/'report.json', identifier)
            if report['status'] != 'blocked' or read_json(original/'exit.json').get('codex_exit') != 0:
                raise RuntimeError('Blocked recovery requires an original blocked report and successful CLI exit')
        elif not pipeline.validate_completion(task, state):
            raise RuntimeError('Original completion evidence failed')
        else:
            # A previously recovered blocked report stays blocked forever. A
            # further maintenance recheck must create a fresh bound gate receipt,
            # even though the task's current state is already sync_pending.
            blocked = read_json(original/'report.json').get('status') == 'blocked'
        attempt = pipeline.directory / ('reverify-' + identifier)
        attempt.mkdir()
        for name in ['report.json', 'exit.json']:
            path = original / name
            if path.is_symlink() or not inside(pipeline.root / '.codex-progress/runs', path):
                raise RuntimeError('Unsafe original completion evidence')
            shutil.copyfile(path, attempt / name)
        credential_path = pipeline.root / '.codex-progress/runtime.env'
        if credential_path.is_symlink():
            raise RuntimeError('Unsafe runtime environment')
        saved = dict(line.split('=', 1) for line in credential_path.read_text().splitlines() if line)
        allowed = {'DATABASE_URL', 'TEST_DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET',
                   'S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET', 'S3_REGION',
                   'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'MAILPIT_URL', 'CUSTOMER_WEB_URL'}
        pipeline.env.update({key: value for key, value in saved.items() if key in allowed})
        pipeline.env['NOTIFICATIONS_EXTERNAL_ENABLED'] = 'false'
        pipeline.sandbox_style = sandbox_style_from_help(capture(['codex', 'sandbox', '--help'], pipeline.root, env=pipeline.env))
        if pipeline.sandbox_preflight():
            raise RuntimeError('Sandbox preflight failed; pending state unchanged; see sandbox-preflight.log')
        snapshot = pipeline.github.snapshot()
        expected = pipeline.control_hashes()
        passed = pipeline.verify(identifier, attempt)
        pipeline.guard(expected)
        if not passed or pipeline.github.snapshot() != snapshot:
            raise RuntimeError('Mandatory gates failed or source changed; pending state unchanged')
        updated = dict(state, evidence=str(attempt.relative_to(pipeline.root)), verified_snapshot=snapshot)
        receipt = {'task': identifier, 'previous_evidence': state['evidence'],
            'previous_snapshot': state.get('verified_snapshot'), 'verified_snapshot': snapshot,
            'passed': True, 'development_started': False, 'publication_started': False}
        extra = {}
        if blocked:
            receipt.update(operation='independent-blocked-task-recovery',
                report_sha256=hashlib.sha256((attempt/'report.json').read_bytes()).hexdigest(),
                verification_sha256=hashlib.sha256((attempt/'verification/result.json').read_bytes()).hexdigest())
            atomic(attempt/'reverification.json', receipt)
            extra['independent_recovery_sha256'] = hashlib.sha256((attempt/'reverification.json').read_bytes()).hexdigest()
            updated.update(extra)
        if not pipeline.validate_completion(task, updated):
            raise RuntimeError('New verification evidence failed; pending state unchanged')
        if pipeline.stop_requested():
            raise Stopped()
        if not blocked:
            atomic(attempt/'reverification.json', receipt)
        pipeline.update(identifier, 'sync_pending', 'Mandatory gates rechecked without redevelopment or publication.',
            evidence=updated['evidence'], verified_snapshot=snapshot, previous_evidence=state['evidence'], **extra)
        pipeline.log('PASS: pending publication reverified; no model, commit or push; logs: ' + str(pipeline.directory))
        return 0
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError, Stopped) as exc:
        atomic(pipeline.directory / 'reverification-failure.json', {'task': identifier, 'passed': False,
            'reason': str(exc) or 'Interrupted', 'publication_started': False})
        pipeline.log('Reverification stopped; original pending state/journal preserved. ' + (str(exc) or 'Interrupted'))
        return 130 if isinstance(exc, Stopped) else 2
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)
        pipeline.lock.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument('--task', required=True)
    args = parser.parse_args()
    root = args.root.resolve()
    root_check(root)
    from skills import validate_skills
    validate_skills(root)
    return reverify_pending(TaskPipeline(root, tasks_for(root)), args.task)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, RuntimeError, ValueError) as exc:
        print('ERROR:', exc, file=sys.stderr)
        sys.exit(2)
