"""Exercise the real tokenizer API used by search chunking."""
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from tokenizers import Tokenizer, models, pre_tokenizers

import deploy
from load_narratives import chunks


class TokenizerCompatibilityTests(unittest.TestCase):
    def test_archive_disables_limits_and_preserves_offsets(self):
        original = Tokenizer(models.WordLevel(
            {"[UNK]": 0, "café": 1, "word": 2}, unk_token="[UNK]"
        ))
        original.pre_tokenizer = pre_tokenizers.Whitespace()
        original.enable_truncation(max_length=5)
        original.enable_padding(length=8)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "assets").mkdir()
            with zipfile.ZipFile(root / "assets" / "model.zip", "w") as archive:
                archive.writestr("tokenizer.json", original.to_str())
            with patch.object(deploy, "HERE", root):
                codec = deploy.tokenizer()

        source = "café " + "word " * 300 + "word"
        encoded = codec.encode(source, add_special_tokens=False)
        self.assertEqual(len(encoded.ids), 302)
        self.assertEqual(encoded.offsets[0], (0, 4))
        parts = list(chunks(source, codec))
        self.assertGreater(len(parts), 1)
        self.assertEqual(parts[0][0], 0)
        self.assertEqual(parts[-1][1], len(source))
        for start, end, piece in parts:
            self.assertEqual(piece, source[start:end])
            self.assertLessEqual(len(codec.encode(piece).ids), 256)


if __name__ == "__main__":
    unittest.main()
