"""Exercise Connect descriptor export without a network or the Buf CLI."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import generate_connect_schema as gen


class ConnectSchemaTest(unittest.TestCase):
    def test_message_references_and_scalar_representations(self):
        field = {"type": "TYPE_MESSAGE", "jsonName": "createdAt",
                 "typeName": ".google.protobuf.Timestamp", "label": "LABEL_REPEATED"}
        self.assertEqual(gen.field_schema(field),
                         {"type": "array", "items": {"type": "string", "format": "date-time"}})
        self.assertEqual(gen.ref(".app.v1.Request"), {"$ref": "#/$defs/Request"})
        with self.assertRaisesRegex(ValueError, "Unknown protobuf type"):
            gen.ref(".unrelated.Request")
        optional = {"type": "TYPE_STRING", "jsonName": "fieldsJson", "label": "LABEL_OPTIONAL",
                    "oneofIndex": 0, "proto3Optional": True}
        self.assertEqual(gen.field_schema(optional), {
            "type": "string", "contentMediaType": "application/json",
            "contentSchema": {"$ref": f"urn:otis:contracts:{gen.VERSION}:preparation"},
        })
        with self.assertRaisesRegex(ValueError, "oneof"):
            gen.field_schema(dict(optional, proto3Optional=False))

    def test_check_reports_drift_without_rewriting_the_schema(self):
        dependency = {"package": "third.party", "messageType": [{"name": "Unrelated"}]}
        with self.assertRaisesRegex(ValueError, "No app.v1 services"):
            gen.export({"file": [dependency]})
        method = {"name": "Read", "inputType": ".app.v1.Request", "outputType": ".app.v1.Reply"}
        descriptors = {"file": [dependency, {
            "package": "app.v1", "service": [{"name": "Notes", "method": [method]}],
            "messageType": [{"name": "Request"}, {"name": "Reply"}],
        }]}

        def build(command, *, cwd, check):
            self.assertTrue(check)
            self.assertEqual(cwd, gen.ROOT / "apps/watch-desk")
            Path(command[command.index("-o") + 1]).write_text(json.dumps(descriptors))

        with tempfile.TemporaryDirectory() as folder, patch.object(gen.subprocess, "run", build), \
                patch.object(gen, "TARGET", Path(folder) / "schema.json"):
            with patch.object(sys, "argv", ["generate_connect_schema.py"]):
                gen.main()
            output = json.loads(gen.TARGET.read_text())
            self.assertEqual(set(output["$defs"]), {"Request", "Reply"})
            self.assertEqual(output["x-methods"], {
                "/app.v1.Notes/Read": {"input": "#/$defs/Request", "output": "#/$defs/Reply"},
            })
            with patch.object(sys, "argv", ["generate_connect_schema.py", "--check"]):
                gen.main()
                gen.TARGET.write_text("{}")
                with self.assertRaisesRegex(SystemExit, "drifted"):
                    gen.main()
                self.assertEqual(gen.TARGET.read_text(), "{}")
