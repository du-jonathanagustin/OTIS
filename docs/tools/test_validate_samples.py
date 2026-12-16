"""Build a complete, synthetic ICD sample in a temporary directory."""
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import validate_samples


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def write_lines(path, rows):
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


def make_sample(root, *, dated=True):
    for folder in ["messages", "passages", "audit", "bulk", "originals"]:
        (root / folder).mkdir()
    raw = "NOTE/Café recital/440-880 Hz//"
    (root / "originals/note.txt").write_bytes(raw.encode())
    security = {"classification": "UNCLASSIFIED", "release_to": [], "policy": "example", "status": "unvalidated"}
    issued = "2026-01-02T08:00:00Z"
    common = {"revision": "r1", "type": "NOTE", "originator": "Music club", "command_ids": [],
              "security": security, "subject": "Recital", "issued_at": issued, "expires_at": "2027-01-02T08:00:00Z"}
    if not dated:
        common.update(issued_at=None, expires_at=None)
    message = dict(common, id="sha256:" + digest(raw), serial=None, status="ready", activities=[], contacts=[],
                   periods=[{"id": "v1", "start_at": issued, "end_at": "2026-01-02T09:00:00Z"}],
                   frequencies=[{"id": "f1", "hz": 440, "upper_hz": 880}])
    passage = dict(common, message_id=message["id"], id="sha256:" + digest("recital"), ordinal=1,
                   mentioned_units=[], text="Café recital", embedding_status="pending")
    span = {"start_byte": 0, "end_byte": len(raw.encode()), "start_line": 1, "end_line": 1}
    record = {"id": "note", "set_id": "NOTE", "fields": ["Café recital", "440-880 Hz"], "span": span}

    def event(kind, payload, **extra):
        return dict(id=digest(kind + extra.get("subject_id", "")), kind=kind, message_id=message["id"],
                    revision="r1", recorded_at=issued, security=security, payload=payload, **extra)

    audit = [
        event("source_preserved", {"source": {"filename": "note.txt", "raw_text": raw, "sha256": digest(raw),
                                               "byte_length": len(raw.encode())}}),
        event("parse_completed", {"records": [record]}),
        event("search_projection_prepared", {"passages": [{"id": passage["id"], "source_spans": [span]}]}),
    ]
    for position, subject in enumerate(["v1", "f1"], 1):
        evidence = {"record_id": "note", "field_positions": [position]}
        audit.append(event("fact_interpreted", {"original_fact": {"evidence": evidence}}, subject_id=subject))

    aliases = {"messages": "notes", "passages": "excerpts", "audit": "history"}
    (root / "manifest.json").write_text(json.dumps({
        "message_count": 1, "passage_count": 1, "audit_event_count": len(audit), "index_aliases": aliases,
    }))
    for kind, records in [("messages", [message]), ("passages", [passage]), ("audit", audit)]:
        path = "audit/events.ndjson" if kind == "audit" else kind + ".ndjson"
        write_lines(root / path, records)
        if kind != "audit":
            (root / kind / "note.json").write_text(json.dumps(records[0]))
        action = "create" if kind == "audit" else "index"
        bulk = []
        for item in records:
            bulk.extend([{action: {"_index": aliases[kind], "_id": item["id"]}}, item])
        write_lines(root / "bulk" / (kind + ".bulk.ndjson"), bulk)


class SampleValidationTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.schemas = self.root / "schemas"
        self.schemas.mkdir()
        source = Path(validate_samples.__file__).resolve().parents[1] / "schemas"
        for name in ["message", "types", "passage", "audit-event"]:
            path = source / (name + ".schema.json")
            (self.schemas / path.name).write_bytes(path.read_bytes())
        self.enterContext(patch.object(sys, "argv", [
            "validate_samples", "--samples", str(self.root), "--schemas", str(self.schemas),
            "--raw-source-dir", str(self.root / "originals"),
        ]))

    def test_source_identity_utf8_offsets_and_bulk_records(self):
        root = self.root
        make_sample(root)
        output = self.enterContext(patch.object(sys, "stdout", new_callable=io.StringIO))
        validate_samples.main()
        report = json.loads(output.getvalue())
        self.assertEqual(report["result"], "PASS")
        self.assertEqual(report["audit_events"], 5)
        (root / "originals/note.txt").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "Original source file differs"):
            validate_samples.main()

    def test_unresolved_issue_date_allows_no_expiry(self):
        make_sample(self.root, dated=False)
        with patch.object(sys, "stdout", new_callable=io.StringIO) as output:
            validate_samples.main()
        self.assertEqual(json.loads(output.getvalue())["result"], "PASS")

    def test_inverted_ranges_and_nested_audit_data_remain_invalid(self):
        make_sample(self.root)
        notes = self.root / "messages.ndjson"
        original = notes.read_text()
        # A permissive future schema must not disable the independent audit boundary.
        types = self.schemas / "types.schema.json"
        schema = json.loads(types.read_text())
        schema["$defs"]["period"]["properties"]["raw_text"] = {"type": "string"}
        types.write_text(json.dumps(schema))
        for field, change, error in [
            ("periods", {"raw_text": "internal"}, "Audit detail leaked"),
            ("periods", {"end_at": "2026-01-01T08:00:00Z"}, "End precedes start"),
            ("frequencies", {"upper_hz": 100}, "Invalid frequency range"),
        ]:
            message = json.loads(original)
            message[field][0].update(change)
            write_lines(notes, [message])
            with self.subTest(field=field, change=change), self.assertRaisesRegex(ValueError, error):
                validate_samples.main()

    def test_ndjson_rejects_empty_lines_and_nonfinite_values(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "example.ndjson"
            for text in ["{}\n  \n", '{"example":NaN}\n']:
                file.write_text(text)
                with self.subTest(text=text), self.assertRaises(ValueError):
                    validate_samples.read_lines(file)
