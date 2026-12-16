"""Offline adapter tests. No registry, cluster or SMTP connection is opened."""
from contextlib import redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build
import smoke
import verify_bootstrap as bootstrap


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def run_bootstrap(self, reports):
        images = {'SEARCH_IMAGE': 'server', 'BOOTSTRAP_IMAGE': 'init'}
        (self.root / 'artifact-lock.json').write_text(json.dumps({'images': images}))
        outcomes = ['fixture-id'] + [json.dumps(report) for report in reports]
        healthy = subprocess.CompletedProcess([], 0, stdout='{"status":"green"}', stderr='')
        self.commands = Mock(return_value=healthy)
        with (patch.object(sys, 'argv', ['verify', '--release', str(self.root)]),
              patch.object(bootstrap, 'run') as command,
              patch.object(bootstrap, 'output', side_effect=outcomes),
              patch.object(subprocess, 'run', self.commands),
              patch.object(bootstrap.time, 'sleep', side_effect=AssertionError('unexpected backoff')),
              redirect_stdout(io.StringIO()) as output):
            bootstrap.main()
            self.assertEqual(command.call_args.args[:2], ('docker', 'restart'))
        return json.loads(output.getvalue())

    def test_bootstrap_checks_every_report_and_post_restart_identity(self):
        ok = dict(model_id='test-model', dimension=384, actual_inference='ready')
        result = self.run_bootstrap([ok] * 3)
        self.assertEqual(result['dimension'], 384)
        self.assertTrue(result['model_id_stable'])
        self.assertEqual([c.args[0][1] for c in self.commands.call_args_list],
                         ['exec', 'exec', 'stop', 'rm', 'network'])
        for step in range(3):
            for bad in [dict(dimension=128), dict(model_id=' '), dict(model_id=None),
                        dict(actual_inference='failed'), dict(model_id='different')]:
                reports = [ok] * 3
                reports[step] = dict(ok, **bad)
                with self.subTest(step=step, bad=bad), self.assertRaisesRegex(RuntimeError, 'inference|[Mm]odel'):
                    self.run_bootstrap(reports)
                self.assertEqual([c.args[0][1] for c in self.commands.call_args_list[-4:]],
                                 ['logs', 'stop', 'rm', 'network'])

    def test_smoke_requires_matching_identity_then_publication_and_inference(self):
        (self.root / 'cookie').write_text('parse_command_session=test')
        (self.root / 'password').write_text('test-only')
        (self.root / 'body').write_text('Synthetic test message')
        args = ['smoke', '--origin', 'https://app.invalid', '--ca', 'test-ca',
                '--cookie-file', str(self.root / 'cookie'), '--smtp-host', 'smtp.invalid',
                '--smtp-user', 'test@example.invalid', '--smtp-password-file', str(self.root / 'password'),
                '--smtp-ca', 'test-ca', '--recipient', 'fixture@example.invalid',
                '--body', str(self.root / 'body')]
        statuses = iter([False, True])
        session = dict(authenticated=True, authMode='oidc', user=dict(id='123', username='test'))

        def respond(request, timeout):
            self.assertEqual(request.get_header('Cookie'), 'parse_command_session=test')
            path = request.selector
            if path == '/api/v1/auth/session':
                self.assertEqual(request.get_method(), 'GET')
                result = session
            elif path == '/app.v1.AppService/GetIdentity':
                self.assertEqual(json.loads(request.data), {})
                result = {'username': 'test'}
            elif path == '/api/v1/messages/search':
                query = json.loads(request.data)
                self.assertEqual(query['mode'], 'keyword')
                self.assertEqual(smtp.send_message.call_args.args[0]['Subject'], 'SUBJ: ' + query['query'])
                result = dict(messages=[{'subject': query['query']}, {'subject': 'other'}, {'subject': 'different'}])
            else:
                self.assertEqual(path, '/api/v1/source/status')
                result = dict(modelReady=True, publicationReady=next(statuses))
            return io.BytesIO(json.dumps(result).encode())

        with (patch.object(sys, 'argv', args), patch.object(smoke.ssl, 'create_default_context'),
              patch.object(smoke.smtplib, 'SMTP_SSL') as client,
              patch.object(smoke.urllib.request, 'build_opener') as opener,
              patch.object(smoke.time, 'sleep') as sleep,
              patch.object(smoke.time, 'monotonic', side_effect=[0, 1, 2, 301]),
              redirect_stdout(io.StringIO()) as output):
            smtp = client.return_value.__enter__.return_value
            opener.return_value.open.side_effect = respond
            smoke.main()
            smtp.login.assert_called_once_with('test@example.invalid', 'test-only')
            smtp.send_message.assert_called_once()
            sleep.assert_called_once_with(5)
            self.assertEqual(opener.return_value.open.call_count, 6)
            self.assertEqual(json.loads(output.getvalue().splitlines()[0])['count'], 1)

    def test_build_pins_images_checks_source_and_refuses_to_replace_release(self):
        here = self.root / 'deploy/uds'
        (here / 'charts').mkdir(parents=True)
        for package in ('server', 'ui', 'opensearch'):
            (here / 'packages' / package).mkdir(parents=True)
        (here / 'bundle').mkdir()
        (here / 'bundle/uds-bundle.yaml').write_text('{"metadata":{},"packages":[]}')
        (self.root / 'input').write_bytes(b'initial')
        version = '1.2.3'
        release = here / '.artifacts' / version
        registry = {'Config': {'Labels': {'dev.parse-command.artifact-builder': 'true'}},
                    'State': {'Running': True}}
        inspect = subprocess.CompletedProcess([], 0, stdout=json.dumps([registry]))

        def output(*args):
            if args == ('uds', 'version'):
                return 'v' + build.PINS['uds_cli']
            if args == ('uds', 'zarf', 'version'):
                return 'v' + build.PINS['embedded_zarf']
            if args[0] == 'docker':
                return json.dumps([args[3].split(':1.')[0] + '@sha256:' + 'a' * 64])
            if 'ls-files' in args:
                return 'input'
            return '' if 'status' in args else 'b' * 40

        with (patch.object(sys, 'argv', ['builder', '--version', version]),
              patch.object(build, 'ROOT', self.root), patch.object(build, 'HERE', here),
              patch.object(build, 'output', side_effect=output), patch.object(build, 'run') as command,
              patch.object(build, 'verify_packages') as verify,
              patch.object(subprocess, 'run', return_value=inspect),
              patch.object(build.urllib.request, 'urlopen'), redirect_stdout(io.StringIO())):
            original = build.source_hash()
            (self.root / 'input').write_bytes(b'new content')
            self.assertNotEqual(build.source_hash(), original)
            build.main()
            lock = json.loads((release / 'artifact-lock.json').read_text())
            self.assertEqual(lock['sourceTreeSha256'], build.source_hash())
            verify.assert_called_once_with(release / 'packages', version, 'parse-command', lock['images'])
            self.assertEqual(len(set(lock['images'].values())), 4)
            self.assertFalse(any(c.args[:2] == ('docker', 'run') for c in command.call_args_list))
            self.assertEqual(len([c for c in command.call_args_list if c.args[0] == 'python3']), 1)
            values = here / '.work' / version / 'source/packages/opensearch/images.yaml'
            self.assertEqual(json.loads(values.read_text())['bootstrapImage'], lock['images']['BOOTSTRAP_IMAGE'])
            for entry in (release / 'SHA256SUMS').read_text().splitlines():
                checksum, path = entry.split('  ')
                self.assertEqual(checksum, hashlib.sha256((release / path).read_bytes()).hexdigest())
            with self.assertRaisesRegex(SystemExit, 'completed release'):
                build.main()
