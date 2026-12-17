"""Exercise the pinned tree-sitter APIs used by mutation preparation."""

import unittest

import prepare


class TreeSitterCompatibilityTests(unittest.TestCase):
    def test_comparison_byte_spans(self):
        cases = {
            "rs": "// café\nfn positive(x: i32) -> bool { x > 0 }",
            "ts": "// café\nfunction positive(x: number): boolean { return x > 0; }",
            "tsx": "// café\nfunction positive(x: number): boolean { return x > 0; }",
        }
        for language, sample in cases.items():
            with self.subTest(language=language):
                source = sample.encode("utf-8")
                start = source.index(b"x > 0")
                self.assertEqual(
                    prepare.treesitter_spans(source, language),
                    {(start, start + len(b"x > 0")): ">"},
                )
