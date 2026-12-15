"""Verify local model identity, readiness and retry limits without a live cluster."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import call, patch

import deploy


class ModelBootstrapTests(unittest.TestCase):
    def test_preflight_requires_recognized_version_and_available_primaries(self):
        for version, status, ready in [('3.9.0', 'green', True), ('3.9.0', 'yellow', True),
                                       ('3.9.0', 'red', False), ('3.8.0', 'green', False)]:
            with self.subTest(version=version, status=status), patch.object(
                    deploy, 'request', side_effect=[{'version': {'number': version}}, {'status': status}]):
                if ready:
                    deploy.preflight()
                else:
                    with self.assertRaisesRegex(RuntimeError, 'requires_ready'):
                        deploy.preflight()

    def test_local_archive_must_match_size_and_checksum(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(deploy, 'HERE', Path(directory)):
            (deploy.HERE / 'assets').mkdir()
            archive = deploy.HERE / 'assets/model.zip'
            pin = {'model_content_size_in_bytes': 5,
                   'model_content_hash_value': hashlib.sha256(b'local').hexdigest()}
            (deploy.HERE / 'model.json').write_text(json.dumps(pin))
            archive.write_bytes(b'local')
            self.assertEqual(deploy.pin_and_verify(), pin)
            for content, error in [(b'bad', 'size_mismatch'), (b'other', 'checksum_mismatch')]:
                archive.write_bytes(content)
                with self.subTest(error=error), self.assertRaisesRegex(RuntimeError, error):
                    deploy.pin_and_verify()

    def test_tasks_end_on_completion_error_or_deadline(self):
        with patch.object(deploy.time, 'sleep') as sleep, patch.object(deploy, 'request') as request:
            request.side_effect = [{'state': 'RUNNING'}, {'state': 'COMPLETED'}]
            self.assertEqual(deploy.await_task('one/two')['state'], 'COMPLETED')
            request.assert_called_with('GET', '/_plugins/_ml/tasks/one%2Ftwo')
            sleep.assert_called_once_with(1)
            request.side_effect = None
            for state in ['FAILED', 'CANCELLED', 'COMPLETED_WITH_ERROR']:
                request.return_value = {'state': state}
                with self.subTest(state=state), self.assertRaisesRegex(RuntimeError, 'model_task_failed'):
                    deploy.await_task('task')
            request.reset_mock()
            request.return_value = {'state': 'RUNNING'}
            with self.assertRaisesRegex(RuntimeError, 'model_task_deadline'):
                deploy.await_task('task')
            self.assertEqual(request.call_count, 120)

    def test_duplicate_or_mismatched_registration_stops_before_deployment(self):
        hit = {'_id': 'model', '_source': {'name': 'parse-command-minilm-384-v1',
                                          'model_content_hash_value': 'other'}}
        for hits, error in [([hit, hit], 'ambiguous'), ([hit], 'hash_conflict')]:
            with self.subTest(error=error), patch.object(
                    deploy, 'request', return_value={'hits': {'hits': hits}}) as request:
                with self.assertRaisesRegex(RuntimeError, error):
                    deploy.ensure_model({'model_content_hash_value': 'pinned'})
                self.assertEqual(request.call_count, 1)

    def test_registered_model_reused_and_interrupted_upload_resumes_locally(self):
        pin = {'model_content_hash_value': 'pinned', 'model_content_size_in_bytes': 5}
        hit = {'_id': 'model', '_source': {'name': 'parse-command-minilm-384-v1', **pin}}
        found = {'hits': {'hits': [hit, {'_source': {'name': 'other'}}]}}
        with patch.object(deploy, 'request', side_effect=[found, {'model_state': 'DEPLOYED'}]) as request:
            self.assertEqual(deploy.ensure_model(pin), 'model')
            self.assertEqual(request.call_count, 2)
        with tempfile.TemporaryDirectory() as directory, patch.object(deploy, 'HERE', Path(directory)):
            (deploy.HERE / 'assets').mkdir()
            (deploy.HERE / 'assets/model.zip').write_bytes(b'local')
            responses = [found, {'model_state': 'REGISTERING'}, {}, {'model_state': 'REGISTERED'},
                         {'task_id': 'deploy-local'}, {'state': 'COMPLETED'}]
            with patch.object(deploy, 'request', side_effect=responses) as request:
                self.assertEqual(deploy.ensure_model(pin), 'model')
                self.assertEqual(request.call_args_list[2:], [
                    call('POST', '/_plugins/_ml/models/model/upload_chunk/0', b'local'),
                    call('GET', '/_plugins/_ml/models/model'),
                    call('POST', '/_plugins/_ml/models/model/_deploy', {}),
                    call('GET', '/_plugins/_ml/tasks/deploy-local'),
                ])


if __name__ == '__main__':
    unittest.main()
