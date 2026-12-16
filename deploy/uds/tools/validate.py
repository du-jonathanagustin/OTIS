#!/usr/bin/env python3
"""Render all charts with bounded, nonsecret inputs and check package inventory/policies."""
import argparse
import ipaddress
import json
import re
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parents[1]


def output(*command):
    return subprocess.check_output(command, text=True)


def load_config(path):
    # uds-config.yaml accepts YAML; use the parser bundled with the pinned CLI.
    return json.loads(output('uds', 'zarf', 'tools', 'yq', '-o=json', '.', str(path)))


def inputs(config):
    shared = config['shared']
    common = shared['COMMON']
    server = shared['SERVER']
    intake = server['intake']
    obsolete = {'sessionTtlSeconds', 'oidcPolicy', 'oidcPolicySecret', 'oidcKeySecret'}
    if obsolete.intersection(server):
        raise ValueError('obsolete Authservice settings: migrate to native OIDC inputs')
    network = ipaddress.ip_network(common['imapCidr'], strict=True)
    if network.prefixlen == 0 or network.is_multicast or network.is_unspecified:
        raise ValueError('mailbox egress must use a specific unicast network')
    if common['imapHost'] != intake['host'] or common['imapPort'] != intake['port']:
        raise ValueError('mailbox network and intake host/port must agree')
    if intake['transport'] != 'tls' or intake['tls_ca'] != '/etc/parse-command/mail/ca.crt':
        raise ValueError('verified implicit IMAP TLS and mounted CA are required')
    if intake['password_env'] != 'PARSE_COMMAND_IMAP_PASSWORD' or 'password' in intake:
        raise ValueError('credentials must reference the existing Kubernetes Secret')
    if any(k in intake for k in ('journal', 'max_database_bytes')):
        raise ValueError('SQLite intake settings require snapshot migration before native-state deployment')
    if intake.get('opensearch_url') != 'http://opensearch:9200':
        raise ValueError('intake must use the protected same-namespace OpenSearch endpoint')
    routing = intake.get('sourceRouting')
    if routing is not None:
        if not isinstance(routing, dict) or set(routing) != {'policyId', 'commandIds'}:
            raise ValueError('sourceRouting requires only policyId and commandIds')
        policy = routing['policyId']
        commands = routing['commandIds']
        if not isinstance(policy, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}', policy):
            raise ValueError('sourceRouting policyId must be a bounded versioned identifier')
        if (not isinstance(commands, list) or not 1 <= len(commands) <= 32
                or any(not isinstance(command, str) or not command
                       or len(command.encode('utf-8')) > 256 or command.strip() != command
                       or any(ord(char) < 32 or 127 <= ord(char) <= 159 for char in command)
                       for command in commands)
                or len(set(commands)) != len(commands)):
            raise ValueError('sourceRouting requires 1–32 unique exact command IDs')
    state = server.get('stateIndex', '.parse-command-state-v1')
    custody = intake.get('custody_index', '.parse-command-custody-v1')
    if any(not isinstance(v, str) or not re.fullmatch(r'\.[a-z0-9][a-z0-9._-]{0,252}', v) for v in (state, custody)) or state == custody:
        raise ValueError('state and custody indices must be distinct hidden index names')
    admin = server.get('adminGroup', '/Parse Command/Admin')
    viewer = server.get('viewerGroup', '/Parse Command/Viewer')
    groups = common.get('allowedGroups', ['/Parse Command/Admin', '/Parse Command/Viewer'])
    if not isinstance(groups, list) or len(groups) != 2 or any(not isinstance(g, str) or not g.startswith('/') or len(g) > 256 for g in groups) or not isinstance(admin, str) or not isinstance(viewer, str) or set(groups) != {admin, viewer} or admin == viewer:
        raise ValueError('allowedGroups must match the distinct native Admin and Viewer group paths')
    gateway = common.get('idpGatewayIp', '')
    if not isinstance(gateway, str):
        raise ValueError('IdP gateway override must be an IP address string')
    if gateway:
        address = ipaddress.ip_address(gateway)
        permitted = [ipaddress.ip_network(n) for n in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7')]
        if not any(address.version == n.version and address in n for n in permitted):
            raise ValueError('IdP gateway override must be a private unicast address')
    selector = common.get('idpSelector', {'app': 'tenant-ingressgateway'})
    if not isinstance(selector, dict) or not selector or any(not isinstance(k, str) or not isinstance(v, str) or not k or not v or '*' in k or '*' in v or len(k) > 253 or len(v) > 63 for k, v in selector.items()):
        raise ValueError('IdP egress requires a nonempty exact pod selector')
    namespace = common.get('idpNamespace', 'istio-tenant-gateway')
    if not isinstance(namespace, str) or not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', namespace):
        raise ValueError('IdP egress requires one namespace')
    port = common.get('idpPort', 8443)
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError('IdP egress port must be 1..65535')
    for field in ('legacyStorage', 'requireStateMigration', 'requireStationAssignment'):
        if type(server.get(field, False)) is not bool:
            raise ValueError(field + ' must be a boolean')
    for name in (common.get('clientSecretName', 'parse-command-oidc-client'),
                 server.get('ssoSecret', 'parse-command-sso'), server.get('imapSecret', 'parse-command-imap')):
        if (not isinstance(name, str) or len(name) > 253
                or not all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]*[a-z0-9])?', part) for part in name.split('.'))):
            raise ValueError('native OIDC and IMAP require valid Secret names')
    if common.get('clientSecretName', 'parse-command-oidc-client') in {
        server.get('ssoSecret', 'parse-command-sso'), server.get('imapSecret', 'parse-command-imap')
    }:
        raise ValueError('generated client Secret must not overwrite existing session or mailbox Secrets')
    return shared


def required_secrets(shared):
    server = shared.get('SERVER', {})
    # Package.spec.sso generates the client Secret during installation.
    return [(server.get('ssoSecret', 'parse-command-sso'), ['session-key', 'ca.pem']),
            (server.get('imapSecret', 'parse-command-imap'), ['password', 'ca.crt'])]


def render(shared):
    documents = []
    fake = '127.0.0.1:5119/parse-command/validation@sha256:' + 'a' * 64
    with tempfile.TemporaryDirectory(prefix='parse-command-helm-') as directory:
        values = Path(directory) / 'values.json'
        for name, key in [('config', 'COMMON'), ('opensearch', 'SEARCH'), ('server', 'SERVER'), ('ui', 'UI')]:
            values.write_text(json.dumps({'common': shared['COMMON'], 'config': shared.get(key, {}), 'image': fake, 'bootstrapImage': fake}))
            command = ['helm', 'template', 'parse-command-' + name, str(HERE / 'charts' / name), '--namespace', shared['NAMESPACE'], '--values', str(values)]
            rendered = Path(directory) / (name + '.yaml')
            rendered.write_text(output(*command))
            documents += json.loads(output('uds', 'zarf', 'tools', 'yq', 'eval-all', '-o=json', '[.]', str(rendered)))
            if name == 'config':
                continue
            package = Path(directory) / name
            package.mkdir()
            (package / 'zarf.tpl.yaml').write_text((HERE / 'packages' / name / 'zarf.tpl.yaml').read_text())
            subprocess.run(['uds', 'zarf', 'dev', 'template', str(package), '--set', 'VERSION=0.1.0-validation', '--set', 'NAMESPACE=' + shared['NAMESPACE'], '--set', key + '_IMAGE=' + fake, '--set', 'BOOTSTRAP_IMAGE=' + fake], check=True)
            subprocess.run(['uds', 'zarf', 'dev', 'lint', str(package / 'zarf.gen.yaml'), '--architecture', 'arm64'], check=True)
    return [d for d in documents if d]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate_storage(shared, documents):
    pvcs = [d for d in documents if d['kind'] == 'PersistentVolumeClaim']
    expected = set() if shared.get('SEARCH', {}).get('storage', {}).get('existingClaim') else {'parse-command-search'}
    if shared['SERVER'].get('legacyStorage', False):
        expected.update('parse-command-' + name for name in ('custody', 'private')
                        if not shared['SERVER'].get(name, {}).get('existingClaim'))
    require(sorted(p['metadata']['name'] for p in pvcs) == sorted(expected), 'Unexpected storage claims')
    for claim in pvcs:
        require(claim['metadata'].get('annotations', {}).get('helm.sh/resource-policy') == 'keep',
                'Storage claims must be retained on uninstall')


def validate_workloads(documents):
    workloads = [d for d in documents if d['kind'] in ('Deployment', 'StatefulSet', 'Job')]
    pods = {}
    for workload in workloads:
        template = workload['spec']['template']
        app = template['metadata']['labels']['app']
        pod = template['spec']
        require(app not in pods, f'Duplicate workload for {app}')
        pods[app] = pod
        require(pod.get('serviceAccountName') == app, f'Unexpected service account for {app}')
        require(pod['nodeSelector'].get('kubernetes.io/arch') == 'arm64', f'{app} must select ARM64 nodes')
        require(pod.get('automountServiceAccountToken') is False, f'{app} must disable token automount')
        require(pod['securityContext'].get('runAsNonRoot') is True, f'{app} must run as non-root')
        require(pod['containers'], f'No containers in {app}')
        for container in [*pod['containers'], *pod.get('initContainers', [])]:
            security = container.get('securityContext', {})
            require(security.get('allowPrivilegeEscalation') is False, f'{app} permits privilege escalation')
            capabilities = security.get('capabilities', {})
            require(capabilities.get('drop') == ['ALL'] and not capabilities.get('add'),
                    f'{app} must drop all capabilities')
    require(set(pods) == {'parse-command-' + name for name in ('search', 'bootstrap', 'server', 'ui')},
            'Expected search, bootstrap, server and UI workloads')
    return pods['parse-command-server']


def validate_identity(shared, package, pod):
    common, server = shared['COMMON'], shared['SERVER']
    require(len(package['sso']) == 1, 'Expected a single SSO client')
    sso = package['sso'][0]
    origin = 'https://' + common['host'] + '.' + common['domain']
    require('enableAuthserviceSelector' not in sso, 'Authservice is incompatible with native OIDC')
    require(sso['redirectUris'] == [origin + '/auth/callback'] and sso['webOrigins'] == [origin],
            'Unexpected OIDC redirect or web origin')
    client_secret = common.get('clientSecretName', 'parse-command-oidc-client')
    require(sso['secretConfig']['name'] == client_secret, 'Unexpected OIDC client Secret')
    client_id = common.get('clientId', 'parse-command')
    require(sso['clientId'] == client_id, 'Unexpected OIDC client ID')
    expected = {
        'AUTH_MODE': 'oidc',
        'DEPLOYMENT_PROFILE': 'uds',
        'SEARCH_SECURITY_POLICY': 'uds_mesh_mtls',
        'PUBLIC_URL': origin,
        'OIDC_CLIENT_ID': client_id,
        'ADMIN_GROUP': server.get('adminGroup', '/Parse Command/Admin'),
        'VIEWER_GROUP': server.get('viewerGroup', '/Parse Command/Viewer'),
        'REQUIRE_STATION_ASSIGNMENT': str(server.get('requireStationAssignment', False)).lower(),
        'REQUIRE_STATE_MIGRATION': str(server.get('requireStateMigration', False)).lower(),
    }
    require(sorted(sso['groups']['anyOf']) == sorted([expected['ADMIN_GROUP'], expected['VIEWER_GROUP']]),
            'SSO groups do not match the Admin and Viewer roles')
    env = pod['containers'][0]['env']
    values = {entry['name']: entry.get('value') for entry in env}
    require(len(values) == len(env), 'Duplicate server environment variables')
    for key, value in expected.items():
        require(values.get('PARSE_COMMAND_' + key) == value, f'Unexpected server setting {key}')
    require('PARSE_COMMAND_PRIVATE_DB' not in values, 'Local private database is unsupported')
    require(not any('persistentVolumeClaim' in v for v in pod['volumes']), 'Server must use native state')
    volumes = {v['name']: v.get('secret', {}).get('secretName') for v in pod['volumes']}
    for name, secret in [('client', client_secret), ('sso', server.get('ssoSecret', 'parse-command-sso')),
                         ('mail-ca', server.get('imapSecret', 'parse-command-imap'))]:
        require(volumes.get(name) == secret, f'Unexpected {name} Secret mount')


def validate_documents(shared, documents):
    validate_storage(shared, documents)
    pod = validate_workloads(documents)
    packages = [d['spec'] for d in documents if d['kind'] == 'Package']
    require(len(packages) == 1, 'Expected one UDS Package')
    validate_identity(shared, packages[0], pod)
    network = packages[0]['network']
    common = shared['COMMON']
    idp = {'direction': 'Egress', 'selector': {'app': 'parse-command-server'},
           'remoteNamespace': common.get('idpNamespace', 'istio-tenant-gateway'),
           'remoteSelector': common.get('idpSelector', {'app': 'tenant-ingressgateway'}),
           'port': common.get('idpPort', 8443)}
    require(idp in network['allow'], 'Missing scoped IdP egress')
    require(len(network['expose']) == 1 and network['expose'][0]['service'] == 'web',
            'Only the web service may be exposed')
    require(not any(r.get('remoteGenerated') == 'Anywhere' for r in network['allow']),
            'Unrestricted network access is forbidden')
    peers = [d['spec'] for d in documents if d['kind'] == 'PeerAuthentication']
    require(len(peers) == 1 and peers[0]['mtls']['mode'] == 'STRICT' and not peers[0].get('selector'),
            'Expected namespace-wide STRICT mutual TLS')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, default=HERE / 'uds-config.example.yaml')
    args = parser.parse_args()
    try:
        shared = inputs(load_config(args.config))
        documents = render(shared)
        validate_documents(shared, documents)
    except (KeyError, IndexError, TypeError, ValueError) as error:
        parser.error(f'Invalid deployment configuration or manifest: {error}')
    print(f'Validated {len(documents)} rendered objects, retained search storage (optional legacy claims), four workload images, native OIDC, strict mesh policy, bounded mailbox inputs and three package definitions.')


if __name__ == '__main__':
    main()
