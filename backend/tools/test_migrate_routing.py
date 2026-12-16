from contextlib import redirect_stdout
import copy
import io
import json
import unittest
from unittest import mock
import migrate_routing
from migrate_routing import binding, validate_records
from migrate_state import identity, record


class RetainedRoutingTests(unittest.TestCase):
    def projection(self, commands):
        return {'kind': 'projection', 'key': 'synthetic@r1', 'source': 'synthetic@r1', 'payload': {'core': {'id': 'synthetic', 'revision': 'r1', 'command_ids': commands}, 'audits': []}}

    def test_only_proven_unrouted_core_gets_default_binding(self):
        self.assertEqual(validate_records([self.projection([])], 'r1')['projections'], 1)
        self.assertEqual(binding('r1')['payload']['commandIds'], [])
        for commands in [None, ['SHIP-A']]:
            with self.assertRaisesRegex(ValueError, 'command IDs'):
                validate_records([self.projection(commands)], 'r1')

    def test_demo_or_source_evidence_cannot_be_rebound_as_unrouted(self):
        for kind in ['demo_command_assignment', 'source_routing_applied']:
            core = self.projection([])
            core['payload']['audits'] = [{'kind': kind, 'revision': 'r1'}]
            with self.assertRaisesRegex(ValueError, 'audit evidence'):
                validate_records([core], 'r1')
            receipt = {'kind': 'receipt', 'source': 'synthetic@r1', 'payload': {'audit': [{'kind': kind, 'revision': 'r1'}]}}
            with self.assertRaisesRegex(ValueError, 'audit evidence'):
                validate_records([self.projection([]), receipt], 'r1')

    def test_mailbox_and_receipt_evidence_is_specific_to_one_revision(self):
        mailbox = {'kind': 'mailbox_identity', 'payload': {'revision': 'r1'}}
        receipt = {'kind': 'receipt', 'source': 'synthetic@r1'}
        counts = validate_records([mailbox, receipt], 'r1')
        self.assertEqual(counts['mailboxes'], 1)
        self.assertEqual(counts['receipts'], 1)
        for evidence in (mailbox, receipt):
            with self.subTest(kind=evidence['kind']), self.assertRaisesRegex(ValueError, 'No retained'):
                validate_records([evidence], 'r10')

    def test_retained_publication_and_archived_audit_are_checked(self):
        document = self.projection([])['payload']['core']
        publication = {'kind': 'publication', 'category': 'message', 'payload': {'document': document}}
        self.assertEqual(validate_records([publication], 'r1')['published_documents'], 1)
        audit = {'kind': 'source_routing_applied', 'revision': 'r1'}
        for evidence in [{'kind': 'audit_archive', 'payload': audit},
                         {'kind': 'publication', 'category': 'audit', 'payload': {'document': audit}}]:
            with self.subTest(evidence=evidence), self.assertRaisesRegex(ValueError, 'audit evidence'):
                validate_records([self.projection([]), evidence], 'r1')

    def test_unknown_or_inconsistent_revisions_fail(self):
        with self.assertRaisesRegex(ValueError, 'No retained'):
            validate_records([self.projection([])], 'unknown')
        row = self.projection([]);row['source'] = 'different@r1'
        with self.assertRaisesRegex(ValueError, 'inconsistent'):
            validate_records([row], 'r1')
        with self.assertRaisesRegex(ValueError, 'Invalid interpretation'):
            binding('r*')


class RoutingScanTests(unittest.TestCase):
    index = '.parse-command-test-custody'

    def setUp(self):
        self.target = mock.Mock(spec=migrate_routing.Target)
        self.target.request.side_effect = self.respond
        self.scans = 0
        self.pages = []
        self.bound = None
        self.extra = {}

    def respond(self, method, path, data=None):
        if path == '/' + self.index:
            return 200, {self.index: {'settings': {'index': {'hidden': 'true'}}}}
        if '/_doc/' in path:
            self.assertEqual(method, 'GET')
            if self.bound and path.endswith(identity('source_routing_revision', 'r1')):
                return 200, {'found': True, '_source': self.bound}
            return 404, {'found': False}
        self.assertEqual((method, path), ('POST', '/' + self.index + '/_search?allow_partial_search_results=false'))
        self.assertNotIn('payload.raw', data['_source'])
        if 'search_after' not in data:
            self.scans += 1
        self.pages.append(data.get('search_after'))
        self.assertLess(len(self.pages), 10, 'cursor did not advance')
        key = 'inbox'
        row = {'kind': 'mailbox_identity', 'key': key, 'payload': {'revision': 'r1'}}
        hits = [] if 'search_after' in data else [{'_source': row, 'sort': ['mailbox_identity', key]}]
        return 200, {'timed_out': False, '_shards': {'failed': 0}, 'hits': {'hits': hits}, **self.extra}

    def run_cli(self, *options):
        args = ['migrate_routing', '--custody-index', self.index, '--revision', 'r1', *options]
        with (mock.patch('sys.argv', args), mock.patch.object(migrate_routing, 'Target', return_value=self.target),
              redirect_stdout(io.StringIO()) as stdout):
            migrate_routing.main()
        return json.loads(stdout.getvalue())

    def test_apply_repeats_the_full_scan_and_dry_run_never_writes(self):
        dry = self.run_cli()
        self.assertFalse(dry['already_bound'])
        self.assertFalse(dry['applied'])
        self.assertEqual(dry['counts']['mailboxes'], 1)
        self.target.import_verify.assert_not_called()
        self.target.refresh.assert_not_called()
        self.assertEqual(self.run_cli('--apply'), dict(dry, applied=True))
        self.assertEqual(self.pages, [None, ['mailbox_identity', 'inbox']] * 3)
        self.target.refresh.assert_called_once_with(self.index)
        self.target.import_verify.assert_called_once_with(self.index, [binding('r1')])
        self.bound = binding('r1')
        self.assertTrue(self.run_cli()['already_bound'])

    def test_rejects_incomplete_pages_even_if_empty(self):
        for failure in ({'timed_out': True}, {'timed_out': None}, {'terminated_early': True},
                        {'_shards': {'failed': 1}}, {'_shards': {}}):
            self.extra = {**failure, 'hits': {'hits': []}}
            with self.subTest(failure=failure), self.assertRaisesRegex(ValueError, 'Incomplete custody'):
                self.run_cli('--apply')
        self.target.import_verify.assert_not_called()

    def test_scan_must_advance_in_the_requested_order(self):
        row = {'kind': 'mailbox_identity', 'key': 'a', 'payload': {'revision': 'r1'}}
        hit = {'_source': row, 'sort': ['mailbox_identity', 'a']}
        for page in ([hit, hit], [{'_source': row}], [dict(hit, sort=['mailbox_identity', 'b'])]):
            self.extra = {'hits': {'hits': page}}
            self.pages = []
            with self.subTest(page=page), self.assertRaisesRegex(ValueError, 'cursor'):
                self.run_cli('--apply')
            self.assertEqual(self.pages, [None])
        self.target.import_verify.assert_not_called()

    def test_concurrent_binding_and_failed_refresh_prevent_import(self):
        self.target.refresh.side_effect = ValueError('refresh failed')
        with self.assertRaisesRegex(ValueError, 'refresh failed'):
            self.run_cli('--apply')
        self.target.refresh.side_effect = lambda index: setattr(self, 'bound', binding('r1'))
        with self.assertRaisesRegex(ValueError, 'Custody changed'):
            self.run_cli('--apply')
        self.bound = binding('different')
        with self.assertRaisesRegex(ValueError, 'Existing binding differs'):
            self.run_cli('--apply')
        self.target.import_verify.assert_not_called()

    def test_missing_index_is_not_a_missing_record(self):
        self.target.request.side_effect = None
        self.target.request.return_value = 404, {'error': {'type': 'index_not_found_exception'}}
        with self.assertRaisesRegex(ValueError, 'Cannot inspect'):
            migrate_routing.get_record(self.target, self.index, 'server_lease', 'application')


class WriterLeaseTests(unittest.TestCase):
    def lease(self, available=2030):
        return record('server_lease', 'application', {'token': 'a' * 64}, available=available)

    def test_real_server_deadline_blocks_dry_run_and_apply_before_any_write(self):
        index = '.parse-command-test-active-writer'
        active = self.lease()
        self.assertEqual(active['expires'], 0)
        class Target:
            def __init__(self):
                self.calls = []
            def request(self, method, path, data=None, content='application/json'):
                self.calls.append((method, path))
                if method == 'GET' and path == '/' + index:
                    return 200, {index: {'settings': {'index': {'hidden': 'true'}}}}
                if method == 'GET' and path == '/' + index + '/_doc/' + identity('server_lease', 'application'):
                    return 200, {'found': True, '_source': copy.deepcopy(active)}
                raise AssertionError('Active writer must prevent all scanning or mutation')
        for extra in [[], ['--apply']]:
            target = Target()
            args = ['migrate_routing.py', '--custody-index', index, '--revision', 'r1'] + extra
            with self.subTest(mode=extra), mock.patch('migrate_routing.Target', return_value=target), mock.patch('sys.argv', args), mock.patch('migrate_routing.time.time', return_value=2000):
                with self.assertRaisesRegex(ValueError, 'Stop the application writer'):
                    migrate_routing.main()
                self.assertEqual(len(target.calls), 2)
                self.assertTrue(all(method == 'GET' for method, _ in target.calls))

    def test_expired_available_is_authoritative_and_absent_lease_is_allowed(self):
        expired = self.lease(1999)
        expired['expires'] = 999999
        for lease in [None, expired, self.lease(2000)]:
            with self.subTest(lease=lease), mock.patch('migrate_routing.get_record', return_value=lease), mock.patch('migrate_routing.time.time', return_value=2000):
                migrate_routing.stopped(object(), '.parse-command-test')

    def test_malformed_existing_lease_fails_closed(self):
        malformed = [{}, [], dict(self.lease(), kind='wrong'), dict(self.lease(), key='wrong'), dict(self.lease(), payload={}), dict(self.lease(), payload={'token': None})]
        for deadline in [None, '2030', True, 2030.0, 0, -1, 2**63]:
            malformed.append(dict(self.lease(), available=deadline))
        missing = self.lease();del missing['available'];malformed.append(missing)
        for lease in malformed:
            with self.subTest(lease=lease), mock.patch('migrate_routing.get_record', return_value=lease), mock.patch('migrate_routing.time.time', return_value=2000):
                with self.assertRaisesRegex(ValueError, 'Malformed server lease'):
                    migrate_routing.stopped(object(), '.parse-command-test')


if __name__ == '__main__':
    unittest.main()
