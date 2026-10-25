#!/usr/bin/env python3
"""Explicit local services and private environment, never autonomous development."""
import argparse
import os
from pathlib import Path
import signal
import subprocess
import sys
from services import LocalServices, Stopped
from common import atomic

ROOT = Path(__file__).resolve().parents[2]


def load_environment(root=ROOT):
    path = root / '.local/runtime.env'
    if path.is_symlink() or not path.is_file() or path.stat().st_mode & 0o077:
        raise RuntimeError('Private .local/runtime.env required; use python3 -B scripts/dev/local.py start')
    env = os.environ.copy()
    for row in path.read_text().splitlines():
        key, sep, value = row.partition('=')
        if not sep or not key.replace('_', '').isalnum():
            raise RuntimeError('Invalid runtime ENV syntax')
        env[key] = value
    for name in ['tmp', 'cache/npm', 'cache/docker-buildx']:
        (root / '.local' / name).mkdir(parents=True, exist_ok=True)
    env.update(TMPDIR=str(root / '.local/tmp'), TMPPREFIX=str(root / '.local/tmp/zsh'),
        npm_config_cache=str(root / '.local/cache/npm'), XDG_CACHE_HOME=str(root / '.local/cache'),
        EXPO_NO_TELEMETRY='1', CHECKPOINT_DISABLE='1', PRISMA_HIDE_UPDATE_MESSAGE='1',
        __UNSAFE_EXPO_HOME_DIRECTORY=str(root / '.local/cache/expo'), NOTIFICATIONS_EXTERNAL_ENABLED='false')
    return env


def check_services(services, start=False):
    previous = {}
    def interrupted(*_):
        services.stop = True
        raise Stopped('Interrupted; local data preserved')
    try:
        for sig in [signal.SIGINT, signal.SIGTERM]:
            previous[sig] = signal.signal(sig, interrupted)
        try:
            (services.prepare_services if start else services.check_existing)()
            if services.stop_requested():
                raise Stopped()
            result, code = {'passed': True}, 0
        except Stopped:
            result, code = {'passed': False, 'reason': 'Interrupted; local data preserved'}, 130
        except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
            result, code = {'passed': False, 'reason': str(exc)}, 2
        result.update(operation='services-start' if start else 'services-check', development_started=False)
        atomic(services.directory / 'services-check.json', result)
        print(('PASS' if result['passed'] else 'FAIL') + ': local services; evidence: ' + str(services.directory))
        if not result['passed']:
            print(result['reason'])
        return code
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['start', 'check', 'exec'])
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.operation == 'exec':
        command = args.command[1:] if args.command[:1] == ['--'] else args.command
        if not command:
            parser.error('exec requires -- command [args]')
        # Pass private ENV directly; do not echo/source it or log command credentials.
        os.chdir(ROOT)
        os.execvpe(command[0], command, load_environment())
    return check_services(LocalServices(ROOT), start=args.operation == 'start')


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, RuntimeError) as exc:
        print('FAIL:', str(exc), file=sys.stderr)
        sys.exit(2)
