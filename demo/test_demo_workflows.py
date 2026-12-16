"""Offline checks for the calendar and desk verification clients."""
import io
import json
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import call, patch

import check_calendar
import check_desks
import xnet_mail


class CalendarWorkflowTest(unittest.TestCase):
    def test_create_and_update_use_the_same_uid_and_require_one_current_event(self):
        updates = []
        rejection = None

        def respond(port, path, method="GET", body=None):
            if path == "/auth/session":
                return 200, '{"mode":"local_demo"}'
            if path == "/":
                return 200, '<div id="grid"></div>'
            if method == "PROPFIND":
                self.assertEqual((port, path), (8523, "/events.ics"))
                return 405, ""
            if method == "POST":
                self.assertEqual((port, path), (8080, "/api/v1/calendar/outlook-sync"))
                updates.append(body["ics"])
                return 200, json.dumps({"created" if len(updates) == 1 else "updated": 1})
            self.assertEqual((port, path), (8523, "/events.ics"))
            if len(updates) == 2 and rejection:
                return 200, "".join(updates) if rejection == "duplicate" else updates[0]
            return 200, "BEGIN:VEVENT\nUID:unrelated\nEND:VEVENT\n" + updates[-1]

        with patch.object(check_calendar, "request", side_effect=respond):
            result = check_calendar.verify(8080, 8523)
            self.assertEqual(len(updates), 2)
            for event, title in zip(updates, ["Library test", "Library rescheduled"], strict=True):
                self.assertIn("UID:" + result["uid"], event.splitlines())
                self.assertIn("SUMMARY:" + title, event.splitlines())
            for rejection in ["duplicate", "stale"]:
                updates.clear()
                with self.subTest(viewer=rejection), self.assertRaisesRegex(RuntimeError, "exactly once"):
                    check_calendar.verify(8080, 8523)

    def test_writable_viewer_or_non_demo_cannot_start_sync(self):
        demo = (200, '{"mode":"local_demo"}')
        for replies in [[(200, '{"mode":"oidc"}')], [demo, (200, 'id="grid"'), (200, "")]]:
            with patch.object(check_calendar, "request", side_effect=replies) as request:
                with self.assertRaises(RuntimeError):
                    check_calendar.verify(8080, 8523)
                self.assertEqual(request.call_count, len(replies))


class DeskWorkflowTest(unittest.TestCase):
    def setUp(self):
        marker = "a" * 14
        self.enterContext(patch.object(check_desks.uuid, "uuid4", return_value=SimpleNamespace(hex=marker)))
        self.marker = "reading" + marker
        self.deliver = self.enterContext(patch.object(check_desks, "deliver"))
        self.enterContext(patch.object(check_desks.time, "sleep"))
        self.enterContext(patch.object(check_desks.time, "monotonic", side_effect=range(10)))
        self.enterContext(patch.object(check_desks, "request", side_effect=self.request))
        self.desks = []
        self.opened = []
        self.acknowledged = False
        self.wrong_network = False

    def request(self, port, path, method="GET", body=None):
        self.assertEqual(port, 8080)
        if path == "/auth/session":
            return 200, '{"mode":"local_demo"}'
        self.assertEqual(method, "POST")
        endpoint = path.removeprefix("/api/v1/")
        if endpoint == "settings/preferences":
            result = {"deskNetwork": "ALL", "keep": True}
        elif endpoint == "settings/save-preferences":
            self.assertTrue(body["keep"])
            self.desks.append(body["deskNetwork"])
            result = body
        elif endpoint == "messages/search":
            self.assertEqual(body, {"query": self.marker, "mode": "keyword"})
            desk = self.desks[-1]
            keys = ["low"] if desk == "LOW" else ["high1", "high2"]
            result = {
                "messages": [{"sourceMessageId": key, "subject": self.marker} for key in keys],
                "meta": {"arrivalNetworks": {key: ["OTHER" if self.wrong_network else desk] for key in keys}},
            }
        elif endpoint == "xnet/list":
            notice = {
                "id": "notice", "version": 1, "unread": not self.acknowledged,
                "acknowledgedAt": "saved" if self.acknowledged else None,
                "clearedAt": "done" if len(self.opened) == 2 else None,
                "payload": {"shipId": "demo-meridian", "count": 2, "highestPrecedence": "IMMEDIATE",
                            "firstWaitingAt": "first", "latestWaitingAt": "last"},
            }
            result = {"items": [notice] if self.deliver.called else []}
        elif endpoint == "xnet/acknowledge":
            self.assertEqual(body, {"id": "notice", "shipId": "demo-meridian", "version": 1})
            self.acknowledged = True
            result = {}
        elif endpoint == "messages/detail":
            self.assertTrue(self.acknowledged)
            result = {"messages": [{"rawText": self.marker}]}
        elif endpoint == "xnet/opened":
            self.opened.append(body["key"])
            result = {"copied": True}
        else:
            self.fail(f"Unexpected route {path}")
        return 200, json.dumps(result)

    def test_both_desks_acknowledge_clear_and_restore_the_initial_selection(self):
        result = check_desks.verify(8080, 1025, 8)
        self.deliver.assert_called_once()
        self.assertEqual(self.opened, ["high1", "high2"])
        self.assertEqual(self.desks, ["LOW", "HIGH", "LOW", "ALL"])
        self.assertEqual(result["verified"], ["LOW", "HIGH", "notice", "acknowledged", "cleared"])

    def test_unexpected_arrival_stops_before_open_and_restores_preferences(self):
        self.wrong_network = True
        with self.assertRaisesRegex(RuntimeError, "unexpected message"):
            check_desks.verify(8080, 1025, 8)
        self.assertEqual(self.desks, ["LOW", "ALL"])
        self.assertFalse(self.acknowledged)
        self.assertEqual(self.opened, [])


class FictionalMailTest(unittest.TestCase):
    def test_preview_opens_no_connection_and_preserves_unstated_precedence(self):
        with patch.object(sys, "argv", ["xnet_mail.py", "--only-unstated"]), \
                patch.object(xnet_mail.smtplib, "SMTP") as smtp, patch("sys.stdout", new_callable=io.StringIO) as output:
            xnet_mail.main()
            smtp.assert_not_called()
            self.assertIn("Preview: 1 synthetic", output.getvalue())
        items = xnet_mail.messages(xnet_mail.selections(include_unstated=True))
        self.assertEqual([m.get("MMHS-Primary-Precedence") for _, m in items],
                         ["PRIORITY", "IMMEDIATE", "ROUTINE", None])

    def test_smtp_refusal_stops_the_batch(self):
        batch = xnet_mail.messages(xnet_mail.selections())
        with patch.object(xnet_mail.smtplib, "SMTP") as smtp:
            send = smtp.return_value.__enter__.return_value.send_message
            send.side_effect = [{}, {"rejected": (550, b"closed")}]
            with self.assertRaisesRegex(RuntimeError, "delivery_refused"):
                xnet_mail.deliver(batch)
            smtp.assert_called_once_with("127.0.0.1", 1025, timeout=10)
            self.assertEqual(send.call_args_list, [
                call(message, from_addr="fictional-desk@parse-command.test", to_addrs=[xnet_mail.RECIPIENTS[desk]])
                for desk, message in batch[:2]
            ])
