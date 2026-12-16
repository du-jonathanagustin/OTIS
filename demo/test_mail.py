"""Synthetic SMTP and read-only IMAP round trips using only in-memory messages."""
import io
import json
import sys
import unittest
from unittest.mock import call, patch

import mail


class DemoMailTest(unittest.TestCase):
    def setUp(self):
        self.smtp = self.enterContext(patch.object(mail.smtplib, "SMTP"))
        imap_error = mail.imaplib.IMAP4.error
        self.imap = self.enterContext(patch.object(mail.imaplib, "IMAP4"))
        self.imap.error = imap_error
        self.output = self.enterContext(patch.object(sys, "stdout", new_callable=io.StringIO))
        self.enterContext(patch.object(sys, "stderr", new_callable=io.StringIO))
        self.send = self.smtp.return_value.__enter__.return_value.send_message
        self.send.return_value = {}
        self.inbox = self.imap.return_value
        self.inbox.select.return_value = ("OK", [])
        self.reader = self.inbox.__enter__.return_value
        self.reader.response.return_value = ("UIDVALIDITY", [b"27"])

    def invoke(self, *args):
        with patch.object(sys, "argv", ["mail.py", "--host", "127.0.0.1", *args]):
            return mail.main()

    def test_delayed_delivery_preserves_utf8_and_receipt_on_reconnect(self):
        searches = iter([b"", b"42"])

        def reply(operation, *args):
            sent = self.send.call_args.args[0]
            if operation == "SEARCH":
                self.assertEqual(args[-1], f'"{sent["Message-ID"]}"')
                return "OK", [next(searches)]
            self.assertEqual((operation, *args), ("FETCH", b"42", "(UID FLAGS BODY.PEEK[])"))
            return "OK", [(b"1 (UID 42 FLAGS () BODY[])", sent.as_bytes()), b")"]

        self.reader.uid.side_effect = reply
        with patch.object(mail.time, "monotonic", side_effect=[0, 1]), patch.object(mail.time, "sleep") as sleep:
            self.assertEqual(self.invoke("check"), 0)
            sleep.assert_called_once_with(0.25)
        result = json.loads(self.output.getvalue())
        self.assertEqual((result["result"], result["uid"], result["uidvalidity"]), ("ok", "42", "27"))
        self.assertEqual(self.imap.call_count, 2)
        self.assertEqual(self.inbox.select.call_args_list, [call("INBOX", readonly=True)] * 2)
        self.send.assert_called_once()

    def test_inbox_only_fetches_headers_up_to_the_limit(self):
        with self.assertRaises(SystemExit):
            self.invoke("inbox", "--limit", "0")
        self.imap.assert_not_called()
        self.reader.uid.side_effect = [
            ("OK", [b"40 41 42"]),
            ("OK", [(b"1 (UID 42 FLAGS ())", b"Subject: example\r\n\r\n")]),
        ]
        self.assertEqual(self.invoke("inbox", "--limit", "1"), 0)
        self.assertEqual(json.loads(self.output.getvalue())["messages"][0]["subject"], "example")
        op, uid, query = self.reader.uid.call_args.args
        self.assertEqual((op, uid), ("FETCH", b"42"))
        self.assertIn("BODY.PEEK[HEADER.FIELDS", query)
        self.smtp.assert_not_called()

    def test_smtp_refusal_or_uid_change_cannot_report_success(self):
        self.send.return_value = {"rejected": (550, b"closed")}
        self.assertEqual(self.invoke("check"), 1)
        self.imap.assert_not_called()
        self.send.return_value = {}
        self.reader.response.side_effect = [("UIDVALIDITY", [b"27"]), ("UIDVALIDITY", [b"28"])]
        self.reader.uid.side_effect = lambda op, *_: (
            ("OK", [b"42"]) if op == "SEARCH" else
            ("OK", [(b"1 (UID 42 FLAGS ())", self.send.call_args.args[0].as_bytes())])
        )
        self.assertEqual(self.invoke("check"), 1)
        self.assertEqual(self.output.getvalue(), "")
