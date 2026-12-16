"""Platform compatibility gates: exercise package-list rows without cluster access."""
import base64
from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
from deploy import main, require_platform

VERSION = '1.14.3'


def row(package, version=VERSION):
    return {'package': package, 'version': version, 'namespaceOverride': ''}


class PlatformTests(unittest.TestCase):
    def test_slim_layers_and_existing_standard_platform_are_supported(self):
        for packages in ([row('core-base'), row('core-identity-authorization')],
                         [row('core')],
                         [row('init', 'v0.86.0'), row('core-base'), row('core-identity-authorization')]):
            with self.subTest(packages=packages):
                require_platform(packages, VERSION)

    def test_base_alone_or_identity_alone_cannot_skip_required_capabilities(self):
        for packages in ([], [row('core-base')], [row('core-identity-authorization')], [row('other')]):
            with self.subTest(packages=packages), self.assertRaisesRegex(ValueError, 'core-base and core-identity'):
                require_platform(packages, VERSION)

    def test_mixed_versions_and_similar_version_prefixes_are_rejected(self):
        for bad in ('1.13.0', '1.14.30', '1.14.3-rc.1', '', None):
            for packages in ([row('core-base'), row('core-identity-authorization', bad)],
                             [row('core', bad)],
                             [row('core'), row('core-base', bad)]):
                with self.subTest(packages=packages), self.assertRaisesRegex(ValueError, 'must match pinned version'):
                    require_platform(packages, VERSION)

    def test_pinned_release_flavor_suffixes_are_supported(self):
        for flavor in ('upstream', 'registry1', 'unicorn'):
            packages = [row('core-base', VERSION + '-' + flavor), row('core-identity-authorization', VERSION + '-' + flavor)]
            require_platform(packages, VERSION)

    def test_malformed_package_list_is_rejected(self):
        for packages in ({'packages': []}, None, ['core-base']):
            with self.subTest(packages=packages), self.assertRaisesRegex(ValueError, 'JSON array'):
                require_platform(packages, VERSION)

    def test_local_profile_and_version_lock_agree(self):
        root = TOOLS.parent
        profile = json.loads((root / 'profiles/local-arm64.json').read_text())
        pins = json.loads((root / 'versions.json').read_text())
        self.assertEqual(profile['udsCli'], pins['uds_cli'])
        self.assertEqual(profile['embeddedZarf'], pins['embedded_zarf'])
        self.assertEqual(profile['udsCore'], pins['uds_core'])
        self.assertEqual(profile['platformBundle'], 'oci://ghcr.io/defenseunicorns/packages/uds/bundles/k3d-core-slim-dev:' + pins['uds_core'])
        require_platform([row(name, pins['uds_core']) for name in profile['requiredCorePackages']], pins['uds_core'])
        self.assertFalse(profile['capacityValidated'])


class InstallerTests(unittest.TestCase):
    """Exercise the real preflight with synthetic CLI responses and no cluster."""

    def setUp(self):
        self.config = json.loads((TOOLS.parent / 'uds-config.example.yaml').read_text())
        self.shared = self.config['shared']
        self.shared['COMMON']['imapHost'] = 'mail.test'
        self.shared['SERVER']['intake']['host'] = 'mail.test'
        self.context = 'test-context'
        self.nodes = [('arm64', 'linux')]
        self.pods = ['parse-command-search']
        self.packages = [row('core')]
        self.secret = {key: base64.b64encode(b'x' * 32).decode()
                       for key in ('session-key', 'ca.pem', 'password', 'ca.crt')}
        self.bundle = Path('test-bundle.tar.zst').resolve()
        self.run = self.enterContext(patch('deploy.subprocess.run'))
        self.capture = self.enterContext(patch('deploy.capture', side_effect=self.response))
        self.verify = self.enterContext(patch('deploy.verify_transfer'))
        self.enterContext(patch('deploy.load_config', return_value=self.config))

    def response(self, *command, env):
        path = Path(env['KUBECONFIG'])
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        if 'nodes' in command:
            return json.dumps({'items': [
                {'status': {'nodeInfo': {'architecture': arch, 'operatingSystem': system}}}
                for arch, system in self.nodes]})
        if 'package' in command:
            return json.dumps(self.packages)
        if 'pods' in command:
            return json.dumps({'items': [{'metadata': {'labels': {'app': app}}} for app in self.pods]})
        if 'secret' in command:
            return json.dumps({'data': self.secret})
        self.fail(f'Unexpected read {command}')

    def install(self):
        args = ['deploy.py', '--context', self.context, '--bundle', str(self.bundle),
                '--config', 'test-config.yaml']
        with patch.object(sys, 'argv', args), redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            main()

    def test_explicit_context_is_private_and_all_rollouts_are_checked(self):
        self.install()
        self.verify.assert_called_once_with(self.bundle, 'parse-command')
        first, *commands = self.run.call_args_list
        self.assertEqual(first.args[0], ['kubectl', '--context', self.context, 'config', 'view',
                                         '--minify', '--flatten', '--raw'])
        temporary = self.capture.call_args_list[0].kwargs['env']['KUBECONFIG']
        self.assertFalse(Path(temporary).exists())
        for call in commands:
            self.assertEqual(call.kwargs['env']['KUBECONFIG'], temporary)
            self.assertTrue(call.kwargs['check'])
        self.assertIn(['uds', 'deploy', str(self.bundle), '--confirm', '--architecture', 'arm64'],
                      [call.args[0] for call in commands])
        self.assertEqual([call.args[0][-2] for call in commands if 'rollout' in call.args[0]],
                         ['statefulset/opensearch', 'deployment/parse-command-server',
                          'deployment/parse-command-ui'])

    def test_empty_context_placeholder_and_bad_transfer_stop_before_kubectl(self):
        self.context = ''
        with self.assertRaises(SystemExit):
            self.install()
        self.context = 'test-context'
        self.shared['COMMON']['imapHost'] = 'mail.example.invalid'
        self.shared['SERVER']['intake']['host'] = 'mail.example.invalid'
        with self.assertRaises(SystemExit):
            self.install()
        self.verify.assert_not_called()
        self.shared['COMMON']['imapHost'] = 'mail.test'
        self.shared['SERVER']['intake']['host'] = 'mail.test'
        self.verify.side_effect = ValueError('checksum mismatch')
        with self.assertRaises(SystemExit):
            self.install()
        self.run.assert_not_called()
        self.capture.assert_not_called()

    def test_unsupported_nodes_unrelated_pods_or_wrong_platform_stop_before_deploy(self):
        for field, value in [('nodes', []), ('nodes', [('amd64', 'linux')]),
                             ('nodes', [('arm64', 'windows')]), ('packages', []),
                             ('pods', ['another-application']), ('secret', {})]:
            with self.subTest(field=field), patch.object(self, field, value), self.assertRaises(SystemExit):
                self.install()
        for namespace in ('default', 'kube-system', 'uds-system'):
            with self.subTest(namespace=namespace), self.assertRaises(SystemExit):
                self.shared['NAMESPACE'] = namespace
                self.install()
        self.assertFalse(any(call.args[0][:2] == ['uds', 'deploy'] for call in self.run.call_args_list))


if __name__ == '__main__':
    unittest.main()
