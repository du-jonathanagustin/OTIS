"""Verify the actual checked-in Rust representation from the shared schemas."""
from pathlib import Path
import shutil
import unittest

import generate_types


class RustTypesTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which("rustfmt"), "requires the Rust toolchain with rustfmt")
    def test_every_schema_field_and_validator_matches_the_checked_in_source(self):
        root = Path(__file__).resolve().parents[1]
        path = root / "crates/parse-command-types/src/generated.rs"
        self.assertTrue(generate_types.generate() == path.read_text(),
                        "Run backend/tools/generate_types.py to regenerate Rust DTOs")


class UnformattedRustTypesTest(unittest.TestCase):
    def test_schema_output_matches_checked_in_types_without_rustfmt(self):
        """Compare generator output even on hosts without the Rust toolchain."""
        import re
        from types import SimpleNamespace
        from unittest.mock import patch

        def normalize(source):
            # Preserve literals and word boundaries; ignore formatting and trailing commas.
            parts = re.split(r'("(?:\\.|[^"\\])*")', source)
            for index in range(0, len(parts), 2):
                part = re.sub(r"(?<=\w)\s+(?=\w)", lambda _: chr(0), parts[index])
                parts[index] = re.sub(r"\s+", "", part).replace(chr(0), " ")
                parts[index] = re.sub(r",(?=[)\]}])", "", parts[index])
            return "".join(parts)

        self.assertNotEqual(normalize("pub struct A {}"), normalize("pubstruct A {}"))
        self.assertNotEqual(normalize('x("a b")'), normalize('x("ab")'))

        with patch.object(generate_types.subprocess, "run",
                          side_effect=lambda *args, **kwargs: SimpleNamespace(stdout=kwargs["input"])):
            generated = generate_types.generate()
        root = Path(__file__).resolve().parents[1]
        checked_in = (root / "crates/parse-command-types/src/generated.rs").read_text()
        self.assertEqual(normalize(generated), normalize(checked_in))
