"""Start/check only the runner's local services, without model or publication."""
import signal
import subprocess
from runner import Stopped, atomic


def check_services(pipeline):
    pipeline.acquire(publish_latest=False)
    previous = {}
    def stop(signum, frame):
        pipeline.stop = True
    try:
        for sig in [signal.SIGINT, signal.SIGTERM]:
            previous[sig] = signal.signal(sig, stop)
        try:
            pipeline.prepare_services()
            if pipeline.stop_requested():
                raise Stopped()
            result = {'passed': True, 'operation': 'services-check', 'development_started': False}
            code = 0
        except Stopped:
            result = {'passed': False, 'operation': 'services-check', 'reason': 'Interrupted; local data preserved'}
            code = 130
        except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
            result = {'passed': False, 'operation': 'services-check', 'reason': str(exc)}
            code = 2
        atomic(pipeline.directory / 'services-check.json', result)
        print(('PASS' if result['passed'] else 'FAIL') + ': local services; logs: ' + str(pipeline.directory))
        if not result['passed']:
            print(result['reason'])
        return code
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)
        pipeline.lock.close()
