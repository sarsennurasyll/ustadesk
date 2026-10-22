"""Local-services regression: real Compose rendering; isolated Docker/network I/O."""
import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import unittest
from unittest import mock
import check_services
import runner
import test_runner as legacy


class ServicesTests(unittest.TestCase):
    setUp = legacy.PipelineTests.setUp
    tearDown = legacy.PipelineTests.tearDown

    def pipeline(self, fail=None):
        class DockerBoundary(runner.Pipeline):
            def command(self, args, log_path, timeout, stdin=None, env=None):
                self.commands.append((args, Path(log_path).name, timeout))
                Path(log_path).write_text('simulated Docker boundary\n')
                return 1 if fail and fail in args else 0
        p = DockerBoundary(self.root, self.stages)
        p.commands = []
        p.directory.mkdir(parents=True)
        return p

    def capture(self, args, cwd, **kwargs):
        if 'port' in args:
            return '127.0.0.1:49123'
        if 'exec' in args:
            return 'ustadesk_test' if 'test-db' in args else 'ustadesk_dev'
        self.fail('Unexpected external command: ' + repr(args))

    def test_compose_builds_same_source_without_removed_registry_and_keeps_data(self):
        env = dict(os.environ, USTADESK_DB_PASSWORD='placeholder', USTADESK_STORAGE_PASSWORD='placeholder')
        result = subprocess.run(['docker', 'compose', '--project-name', 'ustadesk-config-test', '--file',
            str(self.root / '.codex-progress/local-services.compose.yaml'), 'config', '--format', 'json'],
            cwd=self.root, env=env, text=True, capture_output=True, check=True)
        config = json.loads(result.stdout)
        storage = config['services']['storage']
        self.assertNotIn('image', storage)
        context = Path(storage['build']['context'])
        self.assertEqual(context, self.root / 'scripts/automation/local-minio')
        dockerfile = (context / 'Dockerfile').read_text()
        self.assertIn('github.com/minio/minio@v0.0.0-20250422221226-0d7408fc9969', dockerfile)
        self.assertIn('GOSUMDB=sum.golang.org', dockerfile)
        self.assertNotIn('COPY .', dockerfile)
        self.assertNotIn('platform', storage)
        self.assertNotIn('GOARCH=amd64', dockerfile)
        self.assertIn('FROM golang:1.24.2-alpine AS build', dockerfile)
        self.assertIn('GOTOOLCHAIN=local', dockerfile)
        self.assertIn('target=/go/pkg/mod,sharing=locked', dockerfile)
        self.assertIn('target=/root/.cache/go-build,sharing=locked', dockerfile)
        self.assertIn('/LICENSE /go/bin/minio-LICENSE', dockerfile)
        self.assertIn('COPY --from=build /go/bin/minio-LICENSE ', dockerfile)
        self.assertNotIn('COPY --from=build /go/pkg/mod', dockerfile)
        self.assertEqual(set(config['volumes']), {'dev-db', 'test-db', 'local-files'})
        self.assertEqual(storage['volumes'][0]['target'], '/data')
        self.assertEqual(storage['volumes'][0]['source'], 'local-files')
        self.assertIn('/minio/health/ready', ' '.join(storage['healthcheck']['test']))
        for service in config['services'].values():
            for port in service['ports']:
                self.assertEqual(port['host_ip'], '127.0.0.1')
                self.assertIn(port.get('published'), (None, '0'))

    def test_failed_build_stops_before_up_without_changing_existing_credentials(self):
        p = self.pipeline(fail='build')
        # Establish credentials once, then simulate the retry after a failed pull/build.
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, 'services-build.log'):
            p.prepare_services()
        path = self.root / '.codex-progress/runtime.env'
        original = path.read_bytes()
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(RuntimeError):
            p.prepare_services()
        self.assertEqual(path.read_bytes(), original)
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual([c[0][-2:] for c in p.commands], [['build', 'storage']] * 2)
        self.assertEqual(list((self.root / '.codex-progress/stages').glob('*.json')), [])

    def test_build_then_up_then_readiness_and_environment(self):
        p = self.pipeline()
        with mock.patch.object(runner, 'capture', side_effect=self.capture), \
             mock.patch.object(p, 'check_service_connections') as ready, contextlib.redirect_stdout(io.StringIO()):
            p.prepare_services()
        self.assertEqual(p.commands[0][0][-2:], ['build', 'storage'])
        self.assertEqual(p.commands[1][0][-5:], ['up', '-d', '--wait', '--wait-timeout', '120'])
        self.assertEqual([c[1] for c in p.commands], ['services-build.log', 'services.log'])
        ready.assert_called_once_with()
        self.assertTrue(p.env['TEST_DATABASE_URL'].endswith('/ustadesk_test?schema=public'))
        self.assertEqual(p.env['S3_ENDPOINT'], 'http://127.0.0.1:49123')
        self.assertEqual(p.env['NOTIFICATIONS_EXTERNAL_ENABLED'], 'false')

    def test_failed_up_never_checks_or_records_success(self):
        p = self.pipeline(fail='up')
        with mock.patch.object(p, 'check_service_connections') as ready, \
             contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, 'services.log'):
            p.prepare_services()
        ready.assert_not_called()
        self.assertNotIn('DATABASE_URL=', (self.root / '.codex-progress/runtime.env').read_text())

    def connection_pipeline(self):
        p = self.pipeline()
        p.env.update(S3_ENDPOINT='http://127.0.0.1:49123', MAILPIT_URL='http://127.0.0.1:49124', SMTP_PORT='49125',
                     USTADESK_DB_PASSWORD='synthetic-placeholder')
        return p

    def test_authenticated_sql_and_http_and_smtp_noop_are_all_required(self):
        p = self.connection_pipeline()
        opener = mock.MagicMock()
        opener.open.return_value.__enter__.return_value.status = 200
        smtp = mock.MagicMock()
        smtp.return_value.__enter__.return_value.noop.return_value = (250, b'OK')
        with mock.patch.object(runner, 'capture', side_effect=self.capture) as docker, \
             mock.patch.object(runner.urllib.request, 'build_opener', return_value=opener), \
             mock.patch.object(runner.smtplib, 'SMTP', smtp), contextlib.redirect_stdout(io.StringIO()):
            p.check_service_connections()
        self.assertEqual(docker.call_count, 2)
        for call in docker.call_args_list:
            self.assertIn('psql', call.args[0])
            self.assertEqual(call.args[0][-1], 'SELECT current_database()')
            self.assertIn('PGPASSWORD', call.args[0])
            self.assertNotIn('synthetic-placeholder', call.args[0])
        self.assertEqual([c.args[0] for c in opener.open.call_args_list],
            ['http://127.0.0.1:49123/minio/health/ready', 'http://127.0.0.1:49124/readyz'])
        smtp.assert_called_once_with('127.0.0.1', 49125, timeout=10)
        smtp.return_value.__enter__.return_value.sendmail.assert_not_called()

    def test_database_auth_failure_blocks_other_checks(self):
        p = self.connection_pipeline()
        with mock.patch.object(runner, 'capture', side_effect=RuntimeError('password authentication failed')), \
             mock.patch.object(runner.urllib.request, 'build_opener') as http, self.assertRaises(RuntimeError):
            p.check_service_connections()
        http.assert_not_called()

    def test_unhealthy_storage_blocks_success_and_smtp(self):
        p = self.connection_pipeline()
        opener = mock.MagicMock()
        opener.open.return_value.__enter__.return_value.status = 503
        with mock.patch.object(runner, 'capture', side_effect=self.capture), \
             mock.patch.object(runner.urllib.request, 'build_opener', return_value=opener), \
             mock.patch.object(runner.smtplib, 'SMTP') as smtp, \
             contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, 'MinIO'):
            p.check_service_connections()
        smtp.assert_not_called()

    def test_services_check_preserves_latest_progress_and_task_states_without_model(self):
        p = runner.Pipeline(self.root, self.stages)
        latest = self.root / '.codex-progress/LATEST'
        latest.write_text('previous-development-run\n')
        progress = (self.root / 'PROGRESS.md').read_bytes()
        state = self.root / '.codex-progress/tasks/01-01.json'
        state.write_text('{"stage":"01-01","status":"interrupted","attempts_total":1}\n')
        saved_state = state.read_bytes()
        with mock.patch.object(p, 'prepare_services') as prepare, \
             mock.patch.object(p, 'execute', side_effect=AssertionError('development forbidden')), \
             contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(check_services.check_services(p), 0)
        prepare.assert_called_once_with()
        self.assertEqual(latest.read_text(), 'previous-development-run\n')
        self.assertEqual((self.root / 'PROGRESS.md').read_bytes(), progress)
        self.assertEqual(state.read_bytes(), saved_state)
        self.assertEqual(list((self.root / '.codex-progress/stages').glob('*.json')), [])
        result = runner.read_json(p.directory / 'services-check.json')
        self.assertTrue(result['passed'])
        self.assertFalse(result['development_started'])

    def test_services_check_records_failure_and_releases_lock(self):
        p = runner.Pipeline(self.root, self.stages)
        with mock.patch.object(p, 'prepare_services', side_effect=RuntimeError('storage build failed')), \
             contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(check_services.check_services(p), 2)
        self.assertTrue(p.lock.closed)
        result = runner.read_json(p.directory / 'services-check.json')
        self.assertFalse(result['passed'])
        self.assertEqual(result['reason'], 'storage build failed')

    def test_cli_services_check_uses_plain_pipeline_without_task_run_initialization(self):
        p = runner.Pipeline(self.root, self.stages)
        with mock.patch.object(runner, 'Pipeline', return_value=p), \
             mock.patch.object(p, 'prepare_services'), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(runner.main(['--root', str(self.root), 'services-check']), 0)
        self.assertFalse((self.root / '.codex-progress/LATEST').exists())
        self.assertFalse((p.directory / 'run-result.json').exists())

    def test_failed_smtp_noop_cannot_report_healthy_services(self):
        p = self.connection_pipeline()
        opener = mock.MagicMock()
        opener.open.return_value.__enter__.return_value.status = 200
        smtp = mock.MagicMock()
        smtp.return_value.__enter__.return_value.noop.return_value = (421, b'Unavailable')
        with mock.patch.object(runner, 'capture', side_effect=self.capture), \
             mock.patch.object(runner.urllib.request, 'build_opener', return_value=opener), \
             mock.patch.object(runner.smtplib, 'SMTP', smtp), \
             contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, 'SMTP'):
            p.check_service_connections()

    def test_services_check_interruption_preserves_state_and_releases_lock(self):
        p = runner.Pipeline(self.root, self.stages)
        with mock.patch.object(p, 'prepare_services', side_effect=runner.Stopped()), \
             contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(check_services.check_services(p), 130)
        self.assertTrue(p.lock.closed)
        self.assertFalse(runner.read_json(p.directory / 'services-check.json')['passed'])
        self.assertFalse((self.root / '.codex-progress/LATEST').exists())

    def build_sequence(self, outcomes):
        p = self.pipeline()
        original = p.command
        pending = iter(outcomes)
        def command(args, log_path, timeout, stdin=None, env=None):
            if args[-2:] != ['build', 'storage']:
                return original(args, log_path, timeout, stdin, env)
            p.commands.append((args, Path(log_path).name, timeout))
            code, output = next(pending)
            Path(log_path).write_text(output)
            return code
        p.command = command
        p.wait_storage_retry = mock.Mock()
        return p

    def test_go_proxy_unexpected_eof_retries_then_runs_required_service_checks(self):
        failure = 'go: downloading github.com/minio/minio\nread "https://proxy.golang.org/module.zip": unexpected EOF\n'
        p = self.build_sequence([(1, failure), (0, 'build completed\n')])
        with mock.patch.object(runner, 'capture', side_effect=self.capture), \
             mock.patch.object(p, 'check_service_connections') as ready, contextlib.redirect_stdout(io.StringIO()):
            p.prepare_services()
        self.assertEqual([call[1] for call in p.commands],
            ['services-build.log', 'services-build-attempt-02.log', 'services.log'])
        self.assertEqual((p.directory / 'services-build.log').read_text(), failure)
        p.wait_storage_retry.assert_called_once_with(5)
        ready.assert_called_once_with()
        report = runner.read_json(p.directory / 'services-build-attempts.json')
        self.assertTrue(report['passed'])
        self.assertEqual([a['exit_code'] for a in report['attempts']], [1, 0])
        self.assertEqual([a['retry'] for a in report['attempts']], [True, False])

    def test_repeated_download_eof_stops_after_three_builds_and_keeps_all_logs(self):
        p = self.build_sequence([(1, 'download: unexpected EOF\n')] * 3)
        with mock.patch.object(p, 'check_service_connections') as ready, \
             contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, 'attempt-03.log'):
            p.prepare_services()
        ready.assert_not_called()
        self.assertEqual(len(p.commands), 3)
        self.assertTrue(all(c[0][-2:] == ['build', 'storage'] for c in p.commands))
        self.assertEqual(p.wait_storage_retry.call_args_list, [mock.call(5), mock.call(15)])
        report = runner.read_json(p.directory / 'services-build-attempts.json')
        self.assertFalse(report['passed'])
        self.assertEqual(len(report['attempts']), 3)
        self.assertFalse(report['attempts'][-1]['retry'])
        self.assertTrue(all((p.directory / a['log']).is_file() for a in report['attempts']))
        self.assertNotIn('DATABASE_URL=', (self.root / '.codex-progress/runtime.env').read_text())

    def test_temporary_registry_failure_is_retried_without_changing_build_command(self):
        p = self.build_sequence([(1, 'load metadata: 503 Service Unavailable\n'), (0, 'OK\n')])
        with contextlib.redirect_stdout(io.StringIO()):
            p.build_storage_image()
        self.assertEqual(len(p.commands), 2)
        self.assertEqual(p.commands[0][0], p.commands[1][0])
        self.assertTrue(runner.read_json(p.directory / 'services-build-attempts.json')['passed'])

    def test_checksum_auth_compiler_platform_and_timeout_failures_are_not_retried(self):
        for code, error in [(1, 'checksum mismatch; previous download: unexpected EOF'),
                            (1, 'permission denied while accessing docker socket'),
                            (1, 'pull access denied: unauthorized; 503'),
                            (1, 'undefined: missingSymbol'),
                            (1, 'module requires go >= 1.25.0'),
                            (1, 'no matching manifest for linux/arm64'),
                            (1, 'exec format error'),
                            (124, 'i/o timeout; RUNNER_TIMEOUT')]:
            with self.subTest(error=error):
                p = self.build_sequence([(code, error)])
                with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(RuntimeError):
                    p.build_storage_image()
                self.assertEqual(len(p.commands), 1)
                p.wait_storage_retry.assert_not_called()
                self.assertFalse(runner.read_json(p.directory / 'services-build-attempts.json')['passed'])

    def test_build_retry_stop_does_not_start_containers_or_overwrite_failure_log(self):
        p = self.build_sequence([(1, 'unexpected EOF\n')])
        p.wait_storage_retry.side_effect = runner.Stopped()
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(runner.Stopped):
            p.prepare_services()
        self.assertEqual(len(p.commands), 1)
        self.assertEqual((p.directory / 'services-build.log').read_text(), 'unexpected EOF\n')
        self.assertEqual(list((self.root / '.codex-progress/stages').glob('*.json')), [])

    def test_backoff_observes_stop_before_sleeping(self):
        p = self.pipeline()
        p.stop = True
        with mock.patch.object(runner.time, 'sleep') as sleep, self.assertRaises(runner.Stopped):
            p.wait_storage_retry(5)
        sleep.assert_not_called()
