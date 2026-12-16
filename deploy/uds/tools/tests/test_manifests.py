"""Exercise the UDS checks with the actual rendered deployment, including rejected changes."""
import copy
import json
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import validate


def resource(documents, kind, name=None):
    return next(d for d in documents if d['kind'] == kind and (not name or d['metadata']['name'] == name))


class SecretNameTests(unittest.TestCase):
    def test_all_secret_references_must_be_kubernetes_names(self):
        for section, field in [('COMMON', 'clientSecretName'), ('SERVER', 'ssoSecret'), ('SERVER', 'imapSecret')]:
            config = json.loads((TOOLS.parent / 'uds-config.example.yaml').read_text())
            for value in ('bad..name', 'bad-.name', 'a' * 254, None):
                config['shared'][section][field] = value
                with self.subTest(field=field, value=value), self.assertRaisesRegex(ValueError, 'Secret names'):
                    validate.inputs(config)
            config['shared'][section][field] = 'custom.secret-1'
            self.assertEqual(validate.inputs(config)[section][field], 'custom.secret-1')


@unittest.skipUnless(shutil.which('helm') and shutil.which('uds'), 'requires the Helm and UDS CLI tools')
class ManifestTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shared = validate.inputs(validate.load_config(TOOLS.parent / 'uds-config.example.yaml'))
        cls.documents = validate.render(cls.shared)

    def setUp(self):
        self.docs = copy.deepcopy(self.documents)
        self.package = resource(self.docs, 'Package')['spec']
        self.sso = self.package['sso'][0]
        self.network = self.package['network']
        self.server = resource(self.docs, 'Deployment', 'parse-command-server')
        self.pod = self.server['spec']['template']['spec']

    def check(self):
        validate.validate_documents(self.shared, self.docs)

    def test_valid_deployment_and_storage_options(self):
        self.check()
        shared = copy.deepcopy(self.shared)
        shared['SERVER'].update(legacyStorage=True, custody={'existingClaim': 'retained'})
        shared['SEARCH'] = {'storage': {'existingClaim': 'search'}}
        pvc = resource(self.docs, 'PersistentVolumeClaim')
        pvc['metadata']['name'] = 'parse-command-private'
        validate.validate_documents(shared, self.docs)
        pvc['metadata']['annotations'].clear()
        with self.assertRaisesRegex(ValueError, 'retained'):
            validate.validate_documents(shared, self.docs)

    def test_missing_or_duplicated_resources_are_rejected(self):
        for kind in ['Package', 'PeerAuthentication', 'Deployment', 'Job', 'PersistentVolumeClaim']:
            item = resource(self.docs, kind)
            for invalid in (self.docs + [item], [doc for doc in self.docs if doc is not item]):
                with self.subTest(kind=kind, count=len(invalid)), self.assertRaises(ValueError):
                    validate.validate_documents(self.shared, invalid)

    def test_workload_identity_and_security(self):
        for settings, key, value in [
                (self.pod, 'serviceAccountName', 'default'),
                (self.pod, 'automountServiceAccountToken', True),
                (self.pod['nodeSelector'], 'kubernetes.io/arch', 'amd64'),
                (self.pod['securityContext'], 'runAsNonRoot', False),
                (self.pod, 'containers', [])]:
            with self.subTest(key=key), patch.dict(settings, {key: value}), self.assertRaises(ValueError):
                self.check()
        init = copy.deepcopy(self.pod['containers'][0])
        self.pod['initContainers'] = [init]
        self.check()
        for container in [init, self.pod['containers'][0]]:
            for key, value in [('allowPrivilegeEscalation', True), ('capabilities', {'drop': []}),
                               ('capabilities', {'drop': ['ALL'], 'add': ['NET_ADMIN']})]:
                with self.subTest(key=key), patch.dict(container['securityContext'], {key: value}), self.assertRaises(ValueError):
                    self.check()

    def test_sign_in_and_access_policy(self):
        for key, value in [('enableAuthserviceSelector', {}), ('redirectUris', []), ('webOrigins', ['*']),
                           ('clientId', 'another-client'), ('secretConfig', {'name': 'unrelated'}),
                           ('groups', {'anyOf': ['/unassigned']})]:
            with self.subTest(key=key), patch.dict(self.sso, {key: value}), self.assertRaises(ValueError):
                self.check()
        self.package['sso'].append(self.sso)
        with self.assertRaisesRegex(ValueError, 'single SSO'):
            self.check()

    def test_roles_and_server_settings_must_match_the_configuration(self):
        env = self.pod['containers'][0]['env']
        entries = {entry['name']: entry for entry in env}
        for key in ['AUTH_MODE', 'DEPLOYMENT_PROFILE', 'SEARCH_SECURITY_POLICY', 'ADMIN_GROUP',
                    'VIEWER_GROUP', 'PUBLIC_URL', 'OIDC_CLIENT_ID', 'REQUIRE_STATE_MIGRATION',
                    'REQUIRE_STATION_ASSIGNMENT']:
            entry = entries['PARSE_COMMAND_' + key]
            with self.subTest(key=key), patch.dict(entry, {'value': 'changed'}), self.assertRaisesRegex(ValueError, key):
                self.check()
        env.append(env[0])
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            self.check()
        env[-1] = {'name': 'PARSE_COMMAND_PRIVATE_DB', 'value': '/tmp/old.db'}
        with self.assertRaisesRegex(ValueError, 'private database'):
            self.check()

    def test_only_expected_secret_mounts_and_no_persistent_state(self):
        volumes = {v['name']: v for v in self.pod['volumes']}
        for name in ['client', 'sso', 'mail-ca']:
            with self.subTest(name=name), patch.dict(volumes[name]['secret'], {'secretName': 'other'}):
                with self.assertRaisesRegex(ValueError, 'Secret mount'):
                    self.check()
        self.pod['volumes'].append({'name': 'old', 'persistentVolumeClaim': {}})
        with self.assertRaisesRegex(ValueError, 'native state'):
            self.check()

    def test_namespace_mtls_and_network_scope(self):
        peer = resource(self.docs, 'PeerAuthentication')['spec']
        for key, value in [('selector', {'matchLabels': {'app': 'web'}}), ('mtls', {'mode': 'PERMISSIVE'})]:
            with self.subTest(key=key), patch.dict(peer, {key: value}), self.assertRaisesRegex(ValueError, 'STRICT'):
                self.check()
        for exposure in ([], [{'service': 'opensearch'}], self.network['expose'] * 2):
            with self.subTest(exposure=exposure), patch.dict(self.network, {'expose': exposure}):
                with self.assertRaisesRegex(ValueError, 'web service'):
                    self.check()
        idp = next(r for r in self.network['allow'] if r.get('port') == self.shared['COMMON']['idpPort'])
        for key in ['direction', 'selector', 'port', 'remoteNamespace', 'remoteSelector']:
            with self.subTest(key=key), patch.dict(idp, {key: None}), self.assertRaisesRegex(ValueError, 'IdP'):
                self.check()
        self.network['allow'].append({'remoteGenerated': 'Anywhere'})
        with self.assertRaisesRegex(ValueError, 'Unrestricted'):
            self.check()

    def test_validation_is_active_under_optimized_python(self):
        self.pod['automountServiceAccountToken'] = True
        script = 'import json, sys, validate; validate.validate_documents(*json.load(sys.stdin))'
        result = subprocess.run([sys.executable, '-O', '-c', script], cwd=TOOLS,
                                input=json.dumps([self.shared, self.docs]), text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('disable token automount', result.stderr)
