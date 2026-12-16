"""Check the search client and offline test without contacting a container runtime."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import query
import search_config as search
import verify_offline as offline


class SearchParameters(unittest.TestCase):
    def test_query_and_filter_limits_are_measured_in_bytes(self):
        text = "é" * 120
        params = search.parameters(text, command_ids=["é" * 128] * 32)
        self.assertEqual(params["query"], text)
        self.assertTrue(params["has_command_ids"])
        self.assertFalse(params["has_types"])
        for value in [None, True, " ", text + "a"]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                search.parameters(value)
        for options in [{"types": [None]}, {"types": [" "]}, {"command_ids": "site"},
                        {"classifications": ["é" * 129]}, {"types": ["x"] * 33}, {"dsl": {}}]:
            with self.subTest(options=options), self.assertRaises(ValueError):
                search.parameters("library", **options)

    def test_template_selection_rejects_partial_results(self):
        result = {"took": 3, "hits": {"hits": [{"_score": 1, "_source": {"id": "note"}}]}}
        with patch.object(query, "request", return_value=result) as send:
            for mode in ("keyword", "semantic", "hybrid"):
                response = query.search(mode, "library")
                self.assertEqual(response["hits"], [{"score": 1, "id": "note"}])
                method, path, params = send.call_args.args
                self.assertEqual(method, "POST")
                self.assertEqual(params["id"], search.TEMPLATE_PREFIX + mode + "-v1")
                self.assertIn("allow_partial_search_results=false", path)
                self.assertEqual("search_pipeline=" in path, mode == "hybrid")
            with self.assertRaises(ValueError):
                query.search("unknown", "library")
            self.assertEqual(send.call_count, 3)
            for incomplete in [{"timed_out": True}, {"_shards": {"failed": 1}}]:
                send.return_value = dict(result, **incomplete)
                with self.assertRaisesRegex(RuntimeError, "search_incomplete"):
                    query.search("keyword", "library")

    def test_issue_times_require_an_ordered_utc_range(self):
        start, end = "2026-02-01T00:00:00Z", "2026-02-01T00:00:01Z"
        params = search.parameters("library", issued_from=start, issued_to=end)
        self.assertEqual((params["issued_from"], params["issued_to"]), (start, end))
        self.assertNotIn("issued_to", search.parameters("library", issued_from=start))
        for invalid in [False, start[:-1], "2026-02-01Z", "no-dateZ", start, end]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                search.parameters("library", issued_from=end, issued_to=invalid)


class OfflineCheck(unittest.TestCase):
    def run_probe(self, *, networks=None, vector=None, task="COMPLETED", hits=True, timed_out=False, conflict=None):
        if networks is None:
            networks = {"parse-command_application": {"Aliases": ["opensearch", "local-search"]}}
        if vector is None:
            vector = [0.01] * 384
        self.network_calls = []

        def simulate(*args):
            if args[0] == "compose":
                return "fixture"
            if args[0] == "inspect":
                return json.dumps([{"NetworkSettings": {"Networks": networks}}])
            if args[0] == "network":
                self.network_calls.append(args)
                return ""
            self.assertEqual(args[:3], ("exec", "fixture", "curl"))
            url = args[-1]
            self.assertTrue(url.startswith("http://127.0.0.1:9200/"))
            method = args[args.index("--request") + 1]
            self.assertEqual("--data-binary" in args, method == "POST")
            body = json.loads(args[args.index("--data-binary") + 1]) if method == "POST" else None
            if url.endswith("/_deploy"):
                self.assertEqual(body, {})
                if conflict:
                    return json.dumps({"error": conflict}) + "\n409"
                response = {"task_id": "task"}
            elif url.endswith("/tasks/task"):
                response = {"state": task}
            elif url.endswith("/_simulate"):
                self.assertTrue(body["docs"][0]["_source"]["text"])
                response = {"docs": [{"doc": {"_source": {"embedding_status": "ready", "embedding": vector}}}]}
            elif "/_search/template?" in url:
                self.assertEqual(body["id"], search.TEMPLATE_PREFIX + "hybrid-v1")
                response = {"hits": {"hits": [{"_id": "item"}] if hits else []}, "timed_out": timed_out}
            else:
                self.fail("Unexpected request")
            return json.dumps(response) + "\n200"

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "state").mkdir()
            (root / "state/deployment.json").write_text('{"model_id":"synthetic"}')
            with patch.object(offline, "HERE", root), patch.object(offline, "docker", simulate), \
                 patch.object(offline, "preflight"), patch.object(offline.time, "sleep"), \
                 patch("sys.argv", ["verify_offline.py", "--disconnect-node-for-test"]), \
                 redirect_stdout(io.StringIO()) as report:
                offline.main()
            return json.loads(report.getvalue())

    def test_only_the_explicit_local_network_is_eligible(self):
        with self.assertRaisesRegex(RuntimeError, "single_network"):
            self.run_probe(networks={"other": {}})
        self.assertEqual(self.network_calls, [])

    def test_success_reports_the_local_result_and_restores_aliases(self):
        self.assertEqual(self.run_probe(), {"node_external_networks": 0, "vector_dimensions": 384,
                                          "hybrid_hits": 1, "offline_inference": "passed"})
        self.assertEqual(self.network_calls, [
            ("network", "disconnect", "parse-command_application", "fixture"),
            ("network", "connect", "--alias", "opensearch", "--alias", "local-search",
             "parse-command_application", "fixture"),
        ])

    def test_only_already_deployed_allows_the_probe_to_continue_after_conflict(self):
        self.assertEqual(self.run_probe(conflict="Already deployed")["offline_inference"], "passed")
        with self.assertRaisesRegex(RuntimeError, "offline_deploy_http_409"):
            self.run_probe(conflict="version conflict")
        self.assertEqual(self.network_calls[-1][1], "connect")

    def test_failures_restore_every_network_alias(self):
        for options, message in [({"vector": []}, "inference"), ({"vector": [float("nan")] * 384}, "inference"),
                                 ({"task": "FAILED"}, "deploy_failed"), ({"task": "RUNNING"}, "deadline"),
                                 ({"hits": False}, "hybrid_search"), ({"timed_out": True}, "hybrid_search")]:
            with self.subTest(message=message), self.assertRaisesRegex(RuntimeError, message):
                self.run_probe(**options)
            self.assertEqual(self.network_calls[-1][1:6], ("connect", "--alias", "opensearch",
                                                            "--alias", "local-search"))
