"""Exercise the isolated journal loader without accessing a live index."""
import io
import json
import sys
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import load_intake_test as loader


class JournalLoaderTest(unittest.TestCase):
    def test_request_encodes_json_but_preserves_preformatted_bulk_bytes(self):
        with patch.object(loader.urllib.request, "urlopen") as send:
            for data, ndjson, encoded in [({}, False, b"{}"), (b"{}\n", True, b"{}\n"), (None, False, None)]:
                send.return_value = io.BytesIO(b"{}")
                self.assertEqual(loader.request("POST", "/fixture", data, ndjson), {})
                req = send.call_args.args[0]
                self.assertEqual(req.data, encoded)
                self.assertEqual(req.get_header("Content-type"), "application/x-ndjson" if ndjson else "application/json")
            send.return_value = io.BytesIO(b"x" * 8_388_609)
            with self.assertRaisesRegex(RuntimeError, "response_limit"):
                loader.request("GET", "/fixture")

    def test_bulk_limits_count_and_bytes_and_checks_every_confirmation(self):
        sizes = []

        def respond(method, path, data, ndjson):
            self.assertEqual((method, path, ndjson), ("POST", "/_bulk", True))
            self.assertLessEqual(len(data), 2_097_152)
            lines = data.splitlines()
            self.assertEqual(len(lines) % 2, 0)
            sizes.append(len(lines) // 2)
            return {"items": [{"index": {"status": 201}}] * sizes[-1]}

        with patch.object(loader, "request", side_effect=respond):
            self.assertEqual(loader.bulk([(str(i), "{}") for i in range(101)], "notes"), 101)
            self.assertEqual(sizes, [100, 1])
            large = json.dumps({"text": "a" * 1_100_000})
            self.assertEqual(loader.bulk([("a", large), ("b", large)], "notes"), 2)
            self.assertEqual(sizes, [100, 1, 1, 1])
            with self.assertRaisesRegex(RuntimeError, "single_document_limit"):
                loader.bulk([("c", large * 2)], "notes")
        for items in [[], [{"index": {"status": 429}}]]:
            with patch.object(loader, "request", return_value={"items": items}), \
                    self.assertRaisesRegex(RuntimeError, "bulk_item_failure"):
                loader.bulk([("a", "{}")], "notes")

    def test_create_only_missing_indexes_and_leave_the_runtime_journal_read_only(self):
        created = {}

        def respond(method, path, body=None):
            if path == "/_cluster/health":
                return {"status": "yellow"}
            if method == "GET" and path != "/":
                raise HTTPError(path, 404, "missing", None, None)
            if method == "PUT":
                created[path] = body["mappings"]["properties"]
            return {"hits": {"total": 0}}

        with patch.object(loader, "request", side_effect=respond), \
                patch.object(loader.sqlite3, "connect") as connect, \
                patch.object(sys, "argv", ["load_intake_test.py", "sample.db"]), \
                patch.object(sys, "stdout", new_callable=io.StringIO):
            loader.main()
        self.assertIn("subject", created["/parse-command-intake-test-messages-v1"])
        self.assertIn("payload", created["/parse-command-intake-test-audit-v1"])
        self.assertEqual(connect.return_value.execute.call_args_list[0].args, ("PRAGMA query_only=ON",))
