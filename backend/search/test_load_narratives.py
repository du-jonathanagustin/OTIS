"""Synthetic custody snapshots and deterministic publication responses."""
import hashlib
import io
import json
import sqlite3
import sys
import unittest
from unittest.mock import patch

import load_narratives as loader
from test_verifiers import WordCodec


class NarrativeLoaderTests(unittest.TestCase):
    def test_utf8_source_and_audit_are_bound_to_one_revision(self):
        raw = " — Library café"
        data = raw.encode()
        message_id = "sha256:" + hashlib.sha256(data).hexdigest()
        core = {"type": "NOTE", "originator": "Library", "issued_at": "2026-01-01T00:00:00Z",
                "expires_at": None, "security": {}, "command_ids": [], "subject": "Opening hours"}
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE projections(message_id, revision, core)")
        db.execute("CREATE TABLE audit_outbox(document)")
        db.execute("INSERT INTO projections VALUES(?,?,?)", (message_id, "r1", json.dumps(core)))
        span = {"start_byte": len(" — ".encode()), "end_byte": len(data)}
        for kind, payload in [
            ("source_preserved", {"source": {"raw_text": raw}}),
            ("record_interpreted", {"set_id": "NARR", "record_sequence": 1, "span": span}),
            ("fact_interpreted", {"set_id": "NARR", "record_sequence": 1, "span": span}),
            ("record_interpreted", {"set_id": "OTHER", "record_sequence": 2, "span": span}),
        ]:
            document = dict(kind=kind, payload=payload, message_id=message_id, revision="r1")
            db.execute("INSERT INTO audit_outbox VALUES(?)", (json.dumps(document),))
        [(passage, audit)] = loader.passages(db, WordCodec())
        self.assertEqual(passage["text"], "Library café")
        self.assertEqual(audit["payload"]["passage_id"], passage["id"])
        self.assertEqual(audit["payload"]["set_id"], "NARR")
        self.assertEqual(audit["issued_at"], core["issued_at"])
        self.assertEqual(audit["payload"]["span"], dict(span, representation="decoded_utf8_body"))
        db.execute("UPDATE audit_outbox SET document = replace(document, 'Library', 'Changed')")
        with self.assertRaisesRegex(ValueError, "hash_mismatch"):
            list(loader.passages(db, WordCodec()))

    def test_audit_conflict_compares_content_except_preparation_time(self):
        audit = {"id": "audit", "recorded_at": "new", "payload": {"ordinal": 1}}
        rows = [({"id": "passage"}, audit)]
        for status, ordinal, error in [(201, 1, None), (409, 1, None), (409, 2, "immutable"), (429, 1, "audit_bulk")]:
            replies = [{"items": [{"index": {"status": 200}}, {"create": {"status": status}}]},
                       {"_source": dict(audit, recorded_at="old", payload={"ordinal": ordinal})}]
            with self.subTest(status=status, ordinal=ordinal), patch.object(loader, "request", side_effect=replies) as send:
                if error:
                    with self.assertRaisesRegex(RuntimeError, error):
                        loader.write_batch(rows)
                else:
                    loader.write_batch(rows)
                self.assertEqual(send.call_count, 2 if status == 409 else 1)
                lines = list(map(json.loads, send.call_args_list[0].args[2].splitlines()))
                self.assertEqual(lines[0]["index"]["_id"], "passage")
                self.assertEqual(lines[2]["create"]["_id"], "audit")
                self.assertEqual(lines[3], audit)

    def test_batch_remainder_and_embedding_counts(self):
        batches = []

        def respond(method, path, body=None):
            if path.endswith("/_count"):
                return {"count": 17 if body["query"]["term"]["embedding_status"] == "ready" else 0}
            return {}

        self.enterContext(patch.object(sys, "argv", ["load_narratives.py", "example.db"]))
        self.enterContext(patch.object(sys, "stdout", new=io.StringIO()))
        for name in ["preflight", "pin_and_verify", "tokenizer"]:
            self.enterContext(patch.object(loader, name))
        self.enterContext(patch.object(loader.sqlite3, "connect"))
        self.enterContext(patch.object(loader, "request", side_effect=respond))
        self.enterContext(patch.object(loader, "passages", return_value=range(17)))
        self.enterContext(patch.object(loader, "write_batch", side_effect=lambda rows: batches.append(list(rows))))
        loader.main()
        self.assertEqual(batches, [list(range(16)), [16]])
