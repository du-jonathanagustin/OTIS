"""Bounded demo requests and safe setup of a local calendar."""
import io
import os
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch

import demo_http


class HelperTests(unittest.TestCase):
    def test_loopback_only_json_and_response_limit(self):
        with patch.object(demo_http, "HTTPConnection") as connect:
            connection = connect.return_value
            response = connection.getresponse.return_value
            response.status = 200
            response.read.return_value = b"{}"
            self.assertEqual(demo_http.request(9001, "/session"), (200, "{}"))
            connect.assert_called_once_with("127.0.0.1", 9001, timeout=15)
            origin = {"Origin": "http://127.0.0.1:9001"}
            connection.request.assert_called_once_with("GET", "/session", None, origin)
            response.read.return_value = b"x" * 4_194_305
            with self.assertRaisesRegex(RuntimeError, "test size limit"):
                demo_http.request(9001, "/sync", "POST", {})
            connection.request.assert_called_with("POST", "/sync", "{}", dict(origin, **{"Content-Type": "application/json"}))
            response.read.assert_called_with(4_194_305)
            self.assertEqual(connection.close.call_count, 2)

    @unittest.skipUnless(os.name == "posix", "requires POSIX file permissions")
    def test_calendar_setup_only_creates_a_new_private_directory(self):
        script = Path(__file__).resolve().parent / "calendar/setup.py"
        with tempfile.TemporaryDirectory() as temp, patch("sys.stderr", new=io.StringIO()):
            directory = Path(temp) / "calendar"
            with patch.object(sys, "argv", [str(script), str(directory)]):
                runpy.run_path(str(script), run_name="__main__")
                self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
                self.assertEqual((directory / "server.env").stat().st_mode & 0o777, 0o600)
                self.assertEqual((directory / "users").stat().st_mode & 0o777, 0o444)
                with self.assertRaises(SystemExit):
                    runpy.run_path(str(script), run_name="__main__")
            with patch.object(sys, "argv", [str(script), str(script.parent)]), self.assertRaises(SystemExit):
                runpy.run_path(str(script), run_name="__main__")
