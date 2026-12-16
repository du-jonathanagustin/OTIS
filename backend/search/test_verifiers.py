"""Offline checks for the live search verification commands."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import re
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import verify
import verify_application_search as application


class WordCodec:
    def encode(self, text, **kwargs):
        spans = [match.span() for match in re.finditer(r'\S+', text)]
        return SimpleNamespace(offsets=spans, ids=range(len(spans)))


class PassageBudgetTests(unittest.TestCase):
    def test_byte_limit_moves_the_next_word_to_a_separate_passage(self):
        boundary = 'é' * 4096
        pieces = list(verify.chunks(boundary + ' y', WordCodec()))
        self.assertEqual(pieces, [(0, 4096, boundary), (4097, 4098, 'y')])

    def test_large_unknown_token_splits_without_losing_unicode_characters(self):
        text = 'é' * 4097
        codec = WordCodec()
        # Bound work even if a regression prevents the split from advancing.
        codec.encode = Mock(side_effect=[codec.encode(text)] + [codec.encode('x')] * 5)
        pieces = list(verify.chunks(text, codec))
        self.assertEqual([end - start for start, end, _ in pieces], [1024] * 4 + [1])
        self.assertEqual(''.join(piece for _, _, piece in pieces), text)

    def test_retokenization_can_exceed_the_model_budget(self):
        codec = WordCodec()
        codec.encode = Mock(side_effect=[codec.encode('a b'), SimpleNamespace(ids=range(257)),
                                        codec.encode('a'), codec.encode('b')])
        self.assertEqual(list(verify.chunks('a b', codec)), [(0, 1, 'a'), (2, 3, 'b')])


class SearchVerificationTests(unittest.TestCase):
    def simulate(self, method, path, body=None):
        self.calls.append((method, path))
        if path == '/_ingest/pipeline/_simulate':
            return {'docs': [{'doc': {'_source': {'embedding_status': 'failed', 'text': 'retained'}}}]}
        if path.endswith('/_simulate'):
            return {'docs': [{'error': 'missing text'}]}
        if path == '/_render/template':
            match = {'multi_match': {'query': body['params']['query']}}
            return {'template_output': {'size': 20, 'query': {'bool': {'must': [match]}}}}
        if '/_search/template' in path:
            params = body['params']
            if params['command_ids'] == ['NO-SUCH-COMMAND'] or params.get('issued_from', '').startswith('2027'):
                count = 0
            else:
                count = 1 if params['command_ids'] else 3
            self.assertEqual('search_pipeline=' in path, body['id'].endswith('-hybrid-v1'))
            return {'_shards': {'failed': self.failed}, 'hits': {'hits': [{'_source': {}}] * count}}
        return {}

    def run_contract(self, failed=0):
        self.failed = failed
        self.calls = []
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / 'state'
            state.mkdir()
            (state / 'deployment.json').write_text(json.dumps(dict(model_id='test', model_sha256='hash', index='fixture')))
            with (patch.object(verify, 'preflight'), patch.object(verify, 'HERE', Path(tmp)),
                  patch.object(verify, 'request', side_effect=self.simulate),
                  patch.object(verify, 'tokenizer', return_value=WordCodec()),
                  redirect_stdout(io.StringIO()) as output):
                verify.main()
        return json.loads(output.getvalue())

    def test_contract_exercises_filters_and_cleans_up_on_failed_shards(self):
        result = self.run_contract()
        self.assertEqual(set(result['checks']), {mode + ':' + label
                         for mode in ('keyword', 'semantic', 'hybrid')
                         for label in ('all', 'restricted', 'no_command', 'no_time')})
        with self.assertRaisesRegex(RuntimeError, 'Incomplete verification'):
            self.run_contract(failed=1)
        self.assertEqual(self.calls[-1], ('DELETE', '/parse-command-search-verification-v1'))

    def run_application(self, *, semantic_filter=None, scores=None, extra=None, legacy=False):
        calls = []
        def respond(method, path, body=None):
            if method == 'GET':
                processor = {'score-ranker-processor': {'combination': {'technique': 'rrf'}}}
                return {application.FUSION: {'phase_results_processors': [processor]}}
            if path == '/_render/template':
                filters = body['params']['filters']
                query = body['params']['query']
                text = {'multi_match': {'query': query, 'fields': ['text', 'subject'], 'operator': 'or'}}
                identifier = {'match': {'casualty.identifiers': {'query': query, 'boost': 8}}}
                lexical = {'bool': {'minimum_should_match': 1, 'should': [text, identifier]}}
                keyword = {'bool': {'must': [text if legacy else lexical], 'filter': filters}}
                nested = {'bool': {'filter': filters if semantic_filter is None else semantic_filter}}
                ready = {'term': {'embedding_status': 'ready'}}
                neural = {'neural': {'embedding': {'query_text': query, 'model_id': 'test', 'k': 100,
                                     'filter': {'bool': {'filter': [nested, ready]}}}}}
                hybrid = {'pagination_depth': 100, 'queries': [keyword, neural]}
                return {'template_output': {'size': 100, 'query': {'hybrid': hybrid}}}
            mode = body['id'].split('-')[-2]
            calls.append(mode)
            self.assertEqual('search_pipeline=' in path, mode == 'hybrid')
            self.assertIn('allow_partial_search_results=false', path)
            values = scores if mode == 'hybrid' and scores is not None else [2/61, 2/62]
            hits = [{'_id': str(i), '_source': {}, '_score': score} for i, score in enumerate(values)]
            return {'_shards': {'failed': 0}, 'hits': {'hits': hits}, **(extra or {})}

        with (patch.object(application, 'preflight'), patch.object(application, 'request', side_effect=respond),
              redirect_stdout(io.StringIO())):
            application.main()
        self.assertEqual(calls, ['keyword', 'semantic', 'hybrid'])

    def test_application_verifies_filters_and_combined_rank_arithmetic(self):
        self.run_application()
        for change, reason in [({'legacy': True}, 'v2 keyword'), ({'semantic_filter': []}, 'semantic filters'),
                               ({'scores': [1]}, 'RRF score'), ({'scores': []}, 'no verification results'),
                               ({'extra': {'timed_out': True}}, 'timed out'),
                               ({'extra': {'_shards': {'failed': 1}}}, 'Partial')]:
            with self.subTest(change=change), self.assertRaisesRegex(RuntimeError, reason):
                self.run_application(**change)
