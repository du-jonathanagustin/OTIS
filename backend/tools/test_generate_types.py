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
