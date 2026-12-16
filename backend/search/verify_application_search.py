#!/usr/bin/env python3
"""Read-only checks for the deployed application templates and OpenSearch RRF."""
import math
from deploy import preflight, request
from search_config import ALIAS, FUSION


def main():
    preflight()
    pipeline = request('GET', '/_search/pipeline/' + FUSION)[FUSION]
    combination = pipeline['phase_results_processors'][0]['score-ranker-processor']['combination']
    if combination['technique'] != 'rrf':
        raise RuntimeError('Unexpected fusion technique')
    if combination.get('rank_constant', 60) != 60:
        raise RuntimeError('Unexpected RRF rank constant')
    if combination.get('parameters', {}).get('weights', [.5, .5]) != [.5, .5]:
        raise RuntimeError('Unexpected RRF weights')
    params = {'query': 'communications', 'filters': [{'match_all': {}}]}
    rendered = request('POST', '/_render/template', {
        'id': 'parse-command-passages-hybrid-v2', 'params': params})['template_output']
    hybrid = rendered['query']['hybrid']
    clauses = hybrid['queries']
    if len(clauses) != 2:
        raise RuntimeError('Expected two retrieval clauses')
    # Match the v2 publisher's nested keyword alternatives, including the
    # boosted identifier match. V1 instead placed multi_match directly in must.
    lexical = {'bool': {'minimum_should_match': 1, 'should': [
        {'multi_match': {'query': params['query'], 'fields': ['text', 'subject'], 'operator': 'or'}},
        {'match': {'casualty.identifiers': {'query': params['query'], 'boost': 8}}},
    ]}}
    keyword = clauses[0]['bool']
    if keyword['must'] != [lexical]:
        raise RuntimeError('Incorrect v2 keyword alternatives')
    if keyword['filter'] != params['filters']:
        raise RuntimeError('Incorrect keyword filters')
    neural = clauses[1]['neural']['embedding']
    expected = [{'bool': {'filter': params['filters']}}, {'term': {'embedding_status': 'ready'}}]
    if neural['filter']['bool']['filter'] != expected:
        raise RuntimeError('Incorrect semantic filters')
    if neural['query_text'] != params['query'] or not neural['model_id']:
        raise RuntimeError('Missing semantic query or model')
    if rendered['size'] != 100 or hybrid['pagination_depth'] != 100 or neural['k'] != 100:
        raise RuntimeError('Unexpected candidate window')
    results = {}
    for mode in ('keyword', 'semantic', 'hybrid'):
        suffix = '?allow_partial_search_results=false'
        if mode == 'hybrid':
            suffix += '&search_pipeline=' + FUSION
        result = request('POST', '/' + ALIAS + '/_search/template' + suffix, {
            'id': 'parse-command-passages-' + mode + '-v2', 'params': params})
        if result['_shards']['failed'] != 0 or result.get('timed_out'):
            raise RuntimeError('Partial or timed out search')
        results[mode] = result['hits']['hits']
        if not results[mode]:
            raise RuntimeError(f'{mode}: no verification results')
        if any('embedding' in hit['_source'] for hit in results[mode]):
            raise RuntimeError('Search returned an embedding')
    ranks = {mode: {hit['_id']: rank for rank, hit in enumerate(results[mode], 1)}
             for mode in ('keyword', 'semantic')}
    # A full candidate window cannot establish the rank of omitted clause hits.
    # Use a more selective query/corpus for this arithmetic check if it grows.
    if any(len(results[mode]) >= 100 for mode in ('keyword', 'semantic')):
        raise RuntimeError('verification_candidate_window_full; narrow verification query')
    for hit in results['hybrid']:
        expected = sum(1 / (60 + ranks[mode][hit['_id']])
                       for mode in ranks if hit['_id'] in ranks[mode])
        if not math.isclose(hit['_score'], expected, rel_tol=1e-5, abs_tol=1e-7):
            raise RuntimeError('RRF score mismatch')
    if any(a['_score'] < b['_score'] for a, b in zip(results['hybrid'], results['hybrid'][1:])):
        raise RuntimeError('Hybrid scores are out of order')
    print('Verified: two-clause BM25 + local semantic query, identical metadata filters,')
    print('OpenSearch RRF rank_constant=60, score arithmetic, descending rank and no vectors in results.')
    print('Clause/result counts:', {mode: len(hits) for mode, hits in results.items()})


if __name__ == '__main__':
    main()
