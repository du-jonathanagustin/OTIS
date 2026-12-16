"""Synthetic migration target protocol and failure ordering."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import call, patch
from urllib.error import HTTPError

import migrate_state as migration


STATE = '.parse-command-test-state'
CUSTODY = '.parse-command-test-custody'
URL = 'https://example.invalid:9200'
EXISTS = {'error': {'type': 'resource_already_exists_exception'}}
CREATED = (200, {'acknowledged': True})
REFRESHED = (200, {'_shards': {'failed': 0}})
MISSING = (404, {'found': False})


def schema(name=STATE, hidden='true'):
    definition = json.loads((Path(__file__).parents[1] /
                             'crates/parse-command-state/state-index.json').read_text())
    return {name: {'settings': {'index': {'hidden': hidden}}, 'mappings': definition['mappings']}}


class TargetTests(unittest.TestCase):
    def setUp(self):
        self.target = migration.Target(URL + '/')

    def test_rejects_invalid_endpoints_and_redirects(self):
        for url in ('file:///tmp', 'http://', 'http://@example.invalid', 'http://user:pwd@example.invalid',
                    URL + '/path', URL + '?param=true', URL + '#item', 'http://example.invalid:0'):
            with self.subTest(url=url), self.assertRaisesRegex(ValueError, 'Invalid endpoint'):
                migration.Target(url)
        with self.assertRaisesRegex(ValueError, 'redirect'):
            migration.NoRedirect().redirect_request(None, None, 302, '', {}, URL)

    def test_provision_reads_existing_index_and_sends_json(self):
        conflict = HTTPError(URL, 400, 'already exists', {}, io.BytesIO(migration.encoded(EXISTS)))
        response = io.BytesIO(migration.encoded(schema()))
        response.status = 200
        with patch.object(self.target.opener, 'open', side_effect=[conflict, response]) as opened:
            self.target.provision(STATE)
        put, get = [item.args[0] for item in opened.call_args_list]
        self.assertEqual((put.method, get.method), ('PUT', 'GET'))
        self.assertEqual(put.full_url, URL + '/' + STATE)
        self.assertEqual(get.full_url, put.full_url)
        self.assertEqual(put.get_header('Content-type'), 'application/json')
        self.assertTrue(json.loads(put.data)['settings']['index.hidden'])
        self.assertIsNone(get.data)
        self.assertTrue(response.closed)
        self.assertTrue(conflict.closed)

    def test_provision_requires_acknowledgement_and_exact_hidden_mapping(self):
        invalid = schema()
        invalid[STATE]['mappings']['dynamic'] = True
        for responses in ([(503, EXISTS)], [(400, {})], [(201, {'acknowledged': False})],
                          [CREATED, (503, schema())], [CREATED, (200, invalid)],
                          [CREATED, (200, schema(hidden='false'))]):
            with self.subTest(responses=responses), patch.object(self.target, 'request', side_effect=responses):
                with self.assertRaises(ValueError):
                    self.target.provision(STATE)
        name = STATE.ljust(120, 'a')
        with patch.object(self.target, 'request', side_effect=[CREATED, (200, schema(name))]):
            self.target.provision(name)

    def test_marker_must_be_absent_or_identical(self):
        marker = migration.record('migration', 'sqlite-to-opensearch-v1', {}, state='complete')
        with patch.object(self.target, 'request', side_effect=[MISSING, (200, {'_source': marker})]):
            self.target.check_marker(STATE, marker)
            self.target.check_marker(STATE, marker)
        for response in ((404, {}), (503, {'_source': marker}), (200, {'_source': {}})):
            with self.subTest(response=response), patch.object(self.target, 'request', return_value=response):
                with self.assertRaisesRegex(ValueError, 'migration marker'):
                    self.target.check_marker(STATE, marker)

    def test_bulk_body_and_readback_across_batch_boundary(self):
        rows = [migration.record('draft', str(i), {'text': 'café'}) for i in range(51)]
        responses = []
        for batch in (rows[:50], rows[50:]):
            responses.extend([{'items': [{'create': {'status': 201}} for _ in batch]},
                              {'docs': [{'_source': row} for row in batch]}])
        replies = [io.BytesIO(migration.encoded(obj)) for obj in responses + [REFRESHED[1]]]
        for reply in replies:
            reply.status = 200
        with patch.object(self.target.opener, 'open', side_effect=replies) as opened:
            self.target.import_verify(STATE, rows)
        first, read, last, _, refresh = [item.args[0] for item in opened.call_args_list]
        self.assertEqual(first.get_header('Content-type'), 'application/x-ndjson')
        self.assertTrue(first.data.endswith(b'\n'))
        self.assertEqual(len(first.data.splitlines()), 100)
        self.assertEqual(json.loads(read.data)['ids'], [migration.identity('draft', str(i)) for i in range(50)])
        self.assertEqual([json.loads(line) for line in last.data.splitlines()],
                         [{'create': {'_index': STATE, '_id': migration.identity('draft', '50')}}, rows[-1]])
        self.assertEqual(refresh.full_url, URL + '/' + STATE + '/_refresh')

    def test_write_and_verification_failures_stop_before_refresh(self):
        good = (200, {'items': [{'create': {'status': 201}}]})
        for responses in ([(503, good[1])], [(200, {'items': []})],
                          [(200, {'items': [{'create': {'status': 429}}]})],
                          [good, (503, {})], [good, (200, {'docs': []})]):
            with self.subTest(responses=responses), patch.object(self.target, 'request', side_effect=responses):
                with self.assertRaisesRegex(ValueError, 'Import'):
                    self.target.import_verify(STATE, [migration.record('user', 'test', {})])


class ImportTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        private, custody = [Path(directory.name) / name for name in ('state', 'custody')]
        for path in (private, custody):
            sqlite3.connect(path).close()
        self.args = ['migration', '--private', str(private), '--custody', str(custody),
                     '--url', URL, '--state-index', STATE, '--custody-index', CUSTODY]

    def invoke(self, *options):
        with patch.object(sys, 'argv', self.args + list(options)), redirect_stdout(io.StringIO()) as output:
            migration.main()
        return json.loads(output.getvalue())

    def test_rejects_bad_pair_before_any_network_access(self):
        with patch.object(migration.Target, 'request') as request:
            for name in (STATE, 'public', '.parse-command-', CUSTODY + '/_all', CUSTODY.ljust(121, 'a')):
                self.args[-1] = name
                for flags in ([], ['--apply']):
                    with self.subTest(name=name, flags=flags), self.assertRaises(ValueError):
                        self.invoke(*flags)
            request.assert_not_called()

    def test_dry_run_is_offline_and_both_markers_follow_data(self):
        with patch.object(migration.Target, 'request') as request:
            self.assertNotIn('owner_policy', self.invoke())
            report = self.invoke('--preserve-oidc-owners')
            self.assertEqual(report['owner_policy'], 'preserve_reviewed_oidc')
            request.assert_not_called()
        with patch.object(migration, 'Target', autospec=True) as target:
            self.assertEqual(self.invoke('--preserve-oidc-owners', '--apply'), report)
        marker = migration.record('migration', 'sqlite-to-opensearch-v1', report, state='complete')
        state, custody = migration.convert({}, {})
        self.assertEqual(target.return_value.method_calls, [
            call.provision(STATE), call.check_marker(STATE, marker),
            call.provision(CUSTODY), call.check_marker(CUSTODY, marker),
            call.import_verify(STATE, state), call.import_verify(CUSTODY, custody),
            call.import_verify(STATE, [marker]), call.import_verify(CUSTODY, [marker])])

    def test_bad_second_target_prevents_all_document_writes(self):
        responses = [CREATED, (200, schema()), MISSING, CREATED, (200, schema(CUSTODY, hidden='false'))]
        with patch.object(migration.Target, 'request', side_effect=responses) as request:
            with self.assertRaisesRegex(ValueError, 'schema mismatch'):
                self.invoke('--apply')
            self.assertNotIn('POST', [item.args[0] for item in request.call_args_list])

    def test_refresh_failure_on_second_index_prevents_both_markers(self):
        def respond(method, path, data=None, content=None):
            if path == '/_bulk':
                rows = [json.loads(line) for line in data.splitlines()[1::2]]
                self.assertNotIn('migration', [row['kind'] for row in rows])
                current[:] = rows
                return 200, {'items': [{'create': {'status': 201}} for _ in rows]}
            if path.endswith('/_mget'):
                return 200, {'docs': [{'_source': r} for r in current]}
            if path.endswith('/_refresh'):
                return response if path.startswith('/' + CUSTODY) else REFRESHED
            self.fail(path)
        for response in ((503, REFRESHED[1]), (200, {}), (200, {'_shards': {'failed': 1}})):
            current = []
            with (self.subTest(response=response), patch.object(migration.Target, 'provision'),
                  patch.object(migration.Target, 'check_marker'),
                  patch.object(migration.Target, 'request', side_effect=respond)):
                with self.assertRaisesRegex(ValueError, 'refresh failed'):
                    self.invoke('--apply')
