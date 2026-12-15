"""Synthetic local replay checks without a mailbox or HTTP server."""
from copy import deepcopy
import hashlib
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock
from urllib.parse import urlsplit
from urllib.request import Request

import replay_priority3 as demo


def interval(start, end):
    return {"start": f"2026-11-10T{start}:00Z", "end": f"2026-11-10T{end}:00Z"}


class ReplayTests(unittest.TestCase):
    def setUp(self):
        self.origin = "http://127.0.0.1:18080"
        self.replay = demo.Replay(SimpleNamespace(
            base_url=self.origin, cookie_file=None,
            config_root=Path(__file__).resolve().parents[1] / "config"))

    def test_redirects_stay_local_and_login_does_not_follow_the_spa(self):
        handler = demo.LocalRedirects(urlsplit(self.origin))
        def follow(route, target):
            return handler.redirect_request(Request(self.origin + route), None, 302, "", {}, target)
        self.assertIsNone(follow("/__ark/mock-login", self.origin + "/"))
        self.assertEqual(follow("/entry", self.origin + "/next").full_url, self.origin + "/next")
        for target in ["http://127.0.0.1:18081/", "https://127.0.0.1:18080/", "https://example.invalid/"]:
            with self.subTest(target=target), self.assertRaises(demo.DemoError):
                follow("/entry", target)

    def test_source_only_accepts_one_exact_revision_with_matching_utf8_bytes(self):
        text = "Library café\r\n"
        digest = "sha256:" + hashlib.sha256(text.encode()).hexdigest()
        key = digest + "@v1"
        self.replay.bindings = {"example": {"sourceKey": key}}
        source = {"sourceMessageId": key, "rawText": text}
        other = dict(source, sourceMessageId=digest + "@v2")
        self.replay.post = Mock(return_value={"messages": [source, other]})
        body, evidence = self.replay.source("example")
        self.assertEqual(body, text)
        self.assertEqual(evidence["utf8Bytes"], len(text.encode()))
        self.assertEqual(evidence["contentSha256"], digest)
        self.assertNotIn(text, str(evidence))
        for rows in [[other], [source, source], [dict(source, rawText=None)],
                     [dict(source, rawText="")], [dict(source, rawText=text.strip())]]:
            self.replay.post.return_value = {"messages": rows}
            with self.assertRaises(demo.DemoError):
                self.replay.source("example")

    def test_one_current_record_and_one_movable_event_are_required(self):
        event = {"logicalEventId": demo.EVENT}
        other = {"logicalEventId": "unrelated"}
        for select in [self.replay.event, self.replay.selected_task]:
            self.assertEqual(select({"items": [other, event]}), event)
            for items in [[other], [event, event]]:
                with self.assertRaises(demo.DemoError):
                    select({"items": items})
        chosen = {"id": "local", "fixed": False}
        inputs = {"rules": {"eventId": "local"}, "events": [chosen, {"id": "other", "fixed": False}]}
        self.assertEqual(self.replay.training({"inputs": inputs}), chosen)
        for events in [[], [chosen, chosen], [{"id": "local", "fixed": True}]]:
            with self.assertRaises(demo.DemoError):
                self.replay.training({"inputs": dict(inputs, events=events)})

    def test_conflict_requires_exact_intervals_and_provisional_status(self):
        view = {"inputs": {"events": [{"fixed": True, "interval": interval("10:30", "11:15")}]},
                "assessment": {"status": "feasible", "provisional": True,
                               "alternative": interval("11:15", "11:45"),
                               "collisions": [{"personId": "P-01", "overlap": interval("10:45", "11:15")}]}}
        self.replay.check_conflict(view)
        self.assertEqual(len(self.replay.checks), 4)
        self.assertTrue(all(check["passed"] for check in self.replay.checks))
        for field, value in [("status", "unknown"), ("provisional", False),
                             ("alternative", interval("11:15", "11:46")), ("collisions", [])]:
            invalid = deepcopy(view)
            invalid["assessment"][field] = value
            with self.subTest(field=field), self.assertRaises(demo.DemoError):
                self.replay.check_conflict(invalid)
            self.assertFalse(self.replay.checks[-1]["passed"])

    def test_only_explicit_observations_are_recorded(self):
        self.replay.check("status", True)
        self.replay.check("zero", True, 0)
        self.assertNotIn("observed", self.replay.checks[0])
        self.assertEqual(self.replay.checks[1]["observed"], 0)
