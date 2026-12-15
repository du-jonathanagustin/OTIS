import hashlib
import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError

import check_stack


class DeliveryCheckTests(unittest.TestCase):
    def simulate(self, responses, deadline=30):
        self.sent = []
        self.modes = []
        self.clock = 0
        results = iter(responses)

        def read(request, timeout):
            if request.selector == "/auth/session":
                value = {"mode": "local_demo"}
            elif request.selector == "/api/v1/source/status":
                value = {"modelReady": True}
            elif request.selector == "/api/v1/messages/search":
                mode = json.loads(request.data)["mode"]
                self.modes.append(mode)
                status = next(results)
                if status != 200:
                    raise HTTPError(request.full_url, status, "synthetic", {}, io.BytesIO())
                key = "sha256:" + hashlib.sha256(self.sent[0]).hexdigest() + "@revision"
                value = {"messages": [{"sourceMessageId": key}], "meta": {"executedMode": mode}}
            else:
                self.assertEqual(request.selector, "/api/v1/messages/detail")
                value = {"messages": [{"rawText": self.sent[0].decode(), "processingStatus": "parsed"}]}
            return io.BytesIO(json.dumps(value).encode())

        def advance(seconds):
            self.clock += seconds

        with (
            patch.object(check_stack.urllib.request, "build_opener", return_value=SimpleNamespace(open=read)),
            patch.object(check_stack, "make_message", side_effect=lambda body, subject: body),
            patch.object(check_stack, "deliver", side_effect=lambda args, body: self.sent.append(body)),
            patch.object(check_stack.time, "monotonic", side_effect=lambda: self.clock),
            patch.object(check_stack.time, "sleep", side_effect=advance),
            redirect_stdout(io.StringIO()),
            redirect_stderr(io.StringIO()),
        ):
            check_stack.verify(SimpleNamespace(web_port=8080, timeout=deadline))

    def test_recovery_retries_only_the_interrupted_read(self):
        self.simulate([429, 200, 503, 200, 503, 200])
        self.assertEqual(self.modes, ["keyword", "keyword", "semantic", "semantic", "hybrid", "hybrid"])
        self.assertEqual(len(self.sent), 1)

    def test_persistent_unavailability_expires_at_the_original_deadline(self):
        with self.assertRaisesRegex(RuntimeError, "Timed out waiting for semantic"):
            self.simulate([200, 503, 503], deadline=2)
        self.assertEqual(self.clock, 2)
        self.assertEqual(len(self.sent), 1)

    def test_other_failures_surface_immediately(self):
        for statuses in ([503], [200, 403], [200, 200, 500]):
            with self.subTest(statuses=statuses), self.assertRaises(HTTPError) as error:
                self.simulate(statuses)
            self.assertEqual(error.exception.code, statuses[-1])
            error.exception.close()
            self.assertEqual(self.clock, 0)
