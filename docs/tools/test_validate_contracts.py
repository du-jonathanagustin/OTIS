"""Offline checks for contract discovery and safe validation errors."""
from pathlib import Path
import unittest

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
