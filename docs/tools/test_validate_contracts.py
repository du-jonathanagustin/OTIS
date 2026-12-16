"""Offline checks for contract discovery and safe validation errors."""
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, call, patch

import validate_contracts as validation


class ContractValidationTests(unittest.TestCase):
    def test_parse_requires_unambiguous_json(self):
        self.assertEqual(validation.parse('{"item": {"name": "library"}}'),
                         {"item": {"name": "library"}})
        for raw in ['{"x":1, "x":2}', '{"inner":{"x":1,"x":2}}', 'NaN', '-Infinity', 'Infinity']:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                validation.parse(raw)

    def test_catalog_resolves_and_checks_both_positive_and_negative_examples(self):
        contracts = validation.Contracts()
        examples = validation.parse((validation.SCHEMAS / "examples/contracts.json").read_text())
        self.assertGreaterEqual(validation.cases(contracts), len(examples))
        intake = validation.parse((Path(validation.ROOT) / "backend/config/demo-intake.json").read_text())
        name = contracts.base + "intake-config"
        contracts.check(name, intake)
        with self.assertRaisesRegex(ValueError, "accepted an invalid sample"):
            contracts.check(name, intake, valid=False)
        with self.assertRaises(ValueError) as failed:
            contracts.check(name, {**intake, "password": "never-print-this-value"})
        self.assertNotIn("never-print-this-value", str(failed.exception))
        self.assertIn(name, str(failed.exception))

    def test_references_include_nested_arrays_and_siblings(self):
        schema = {"$ref": "#/$defs/base", "oneOf": [{"$ref": "urn:other"}, {"type": "null"}]}
        self.assertEqual(list(validation.references(schema)), ["#/$defs/base", "urn:other"])


class DemoReadTest(unittest.TestCase):
    def setUp(self):
        self.http = self.enterContext(patch.object(validation, "build_opener")).return_value
        self.contracts = Mock()
        self.contracts.catalog = validation.parse((validation.SCHEMAS / "catalog.json").read_text())

    def test_non_demo_stops_after_session(self):
        self.http.open.return_value = io.BytesIO(b'{"mode":"oidc"}')
        with self.assertRaisesRegex(ValueError, "require a local demo"):
            validation.live(self.contracts, 12345)
        self.http.open.assert_called_once()
        self.assertEqual(self.http.open.call_args.args[0].full_url, "http://127.0.0.1:12345/auth/session")

    def test_reads_follow_capabilities_and_check_both_sides_of_each_exchange(self):
        replies = {
            "/auth/session": {"mode": "local_demo"},
            "/api/v1/auth/session": {"planningDemo": True},
            "/api/v1/anchor/current": {"configured": True, "items": [{}]},
            "/api/v1/settings/preferences": {"deskNetwork": "test"},
            "/api/v1/messages/list": {"messages": [{"sourceMessageId": "example@r1"}]},
        }
        requested = {}
        checks = []

        def respond(request, *, timeout):
            self.assertEqual(request.get_header("Origin"), "http://127.0.0.1:12345")
            self.assertEqual(timeout, 12)
            route = request.get_method() + " " + request.selector
            pair = self.contracts.catalog["http"][route]
            if request.get_method() == "GET":
                self.assertIsNone(request.data)
            else:
                self.assertIsNotNone(request.data)
            body = None if request.data is None else json.loads(request.data)
            requested[request.selector] = body
            if pair["input"]:
                checks.append(call(pair["input"], body))
            result = replies.get(request.selector, {})
            checks.append(call(pair["output"], result))
            return io.BytesIO(json.dumps(result).encode())

        self.http.open.side_effect = respond
        count = validation.live(self.contracts, 12345)
        self.assertEqual(count, self.http.open.call_count)
        self.assertEqual(sum(req.args[0].selector == "/api/v1/planning/read"
                             for req in self.http.open.call_args_list), 1)
        self.assertEqual(self.contracts.check.call_args_list, checks)
        self.assertEqual(requested["/api/v1/planning/read"], {})
        self.assertEqual(requested["/api/v1/xnet/list"], {})
        for path in ["messages/detail", "messages/evidence", "summary"]:
            self.assertEqual(requested["/api/v1/" + path], {"key": "example@r1"})

    def test_command_line_does_not_probe_any_service_by_default(self):
        with patch.object(validation, "cases", return_value=0), patch.object(validation, "live") as live, \
                patch.object(validation, "Contracts", return_value=self.contracts), \
                patch.object(sys, "argv", ["validate_contracts.py"]), patch("sys.stdout", new_callable=io.StringIO):
            self.contracts.schemas = {self.contracts.catalog["connect"]: {"x-methods": {}}}
            self.contracts.version = self.contracts.catalog["version"]
            validation.main()
            live.assert_not_called()
