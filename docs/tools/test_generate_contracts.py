"""Offline regression checks for the generated adapter surface."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import generate_contracts as gen


class ContractsTest(unittest.TestCase):
    def test_check_never_writes_missing_or_outdated_bindings(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(gen, "UI", folder / "client.ts"))
        self.enterContext(patch.object(gen, "SERVER", folder / "server.rs"))
        self.enterContext(patch.object(gen, "typescript", return_value="client"))
        self.enterContext(patch.object(gen, "rust", return_value="server"))
        with patch.object(sys, "argv", ["generate_contracts.py", "--check"]):
            with self.assertRaisesRegex(SystemExit, "Stale client.ts"):
                gen.main()
            self.assertFalse(gen.UI.exists())
        with patch.object(sys, "argv", ["generate_contracts.py"]):
            gen.main()
        with patch.object(sys, "argv", ["generate_contracts.py", "--check"]):
            gen.main()
            gen.SERVER.write_text("old")
            with self.assertRaisesRegex(SystemExit, "Stale server.rs"):
                gen.main()
            self.assertEqual(gen.SERVER.read_text(), "old")

    def test_checked_in_output(self):
        for path, generate in [(gen.UI, gen.typescript), (gen.SERVER, gen.rust)]:
            with self.subTest(path=path):
                self.assertTrue(path.read_text() == generate(),
                                "Regenerate with python3 docs/tools/generate_contracts.py")

    def test_required_nullable_differs_from_optional(self):
        schema = {"required": ["a"], "properties": {
            "a": {"type": ["integer", "null"]}, "b": {"type": "string"}}}
        self.assertEqual(list(gen.ts_fields(schema, "test")), ['"a": number | null;', '"b"?: string;'])

    def test_discriminants_and_fixed_tuples(self):
        self.assertEqual(gen.ts({"oneOf": [{"const": "a"}, {"const": "b"}]}, ""),
                         '"a" | "b"')
        pair = {"type": "array", "prefixItems": [{"type": "string"}, {"type": "integer"}]}
        with self.assertRaises(ValueError):
            gen.ts(pair, "")
        self.assertEqual(gen.ts(dict(pair, minItems=2, maxItems=2), ""), "[string, number]")

    def test_array_items_keep_their_union_and_redundant_literals_collapse(self):
        tags = {"type": "array", "items": {"enum": ["a", "b"]}}
        self.assertEqual(gen.ts(tags, ""), '("a" | "b")[]')
        self.assertEqual(gen.ts({"anyOf": [{"const": "x"}, {"type": "string"}]}, ""), "string")

    def test_adapters_have_consistent_names(self):
        generated = gen.typescript()
        for resource, (name, schema) in gen.TYPES.items():
            if schema.get("x-rust"):
                self.assertIn(f"pub struct {name} {{", gen.rust())
                self.assertIn(f"export interface {name} {{", generated)
            if schema.get("x-form"):
                self.assertIn(f"function create{name}(", generated)
                self.assertEqual(set(schema["required"]), set(schema["properties"]))
                for field in schema["properties"].values():
                    self.assertLessEqual(len(field["default"]), field["maxLength"], resource)
                    self.assertLessEqual(len(field["examples"][0]), field["maxLength"], resource)

    def test_operations_use_resolvable_bindings(self):
        generated = gen.typescript()
        for route, sides in gen.CATALOG["http"].items():
            output = gen.TYPES[sides["output"]][0]
            request = gen.TYPES[sides["input"]][0] if sides["input"] else "undefined"
            self.assertIn(f'"{route}": {{ input: {request}; output: {output} }};', generated)


if __name__ == "__main__":
    unittest.main()
