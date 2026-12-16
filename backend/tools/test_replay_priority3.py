"""Synthetic local replay checks without a mailbox or HTTP server."""
from copy import deepcopy
import hashlib
import io
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call, patch
from urllib.error import HTTPError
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

    def test_login_checks_local_roles_before_submitting_the_form(self):
        replay = self.replay
        replay.args.demo_login = True

        def response(value):
            reply = io.BytesIO(json.dumps(value).encode())
            reply.status = 200
            return reply

        replay.client.open = Mock(side_effect=[
            response({"roles": [{"name": "admin"}]}),
            HTTPError(self.origin, 303, "redirect", {}, io.BytesIO()),
            response({"authMode": "local_demo", "planningDemo": True, "user": {"id": "test", "role": "admin"}}),
            response({"items": []}),
        ])
        replay.login()
        self.assertEqual(replay.actor, "test")
        self.assertEqual(replay.post("work/list"), {"items": []})
        requests = [row.args[0] for row in replay.client.open.call_args_list]
        self.assertEqual([req.data for req in requests], [None, b"role=admin&return=%2Fcalendar", None, b"{}"])
        self.assertEqual(requests[1].get_header("Content-type"), "application/x-www-form-urlencoded")
        self.assertEqual(requests[3].get_header("Content-type"), "application/json")
        self.assertEqual([row["status"] for row in replay.calls], [200, 303, 200, 200])
        replay.client.open = Mock(return_value=response({"roles": [{"name": "viewer"}]}))
        with self.assertRaises(demo.DemoError):
            replay.login()
        replay.client.open.assert_called_once()

    def planning(self):
        return {
            "configured": True, "version": 7, "inputVersion": "v1", "scenarioNow": demo.AMENDED_AT,
            "inputs": {"rules": {"eventId": "local"}, "events": [
                {"id": "fixed", "fixed": True, "interval": interval("10:30", "11:15")},
                {"id": "local", "fixed": False, "interval": interval("10:45", "11:15")},
            ]},
            "assessment": {"status": "feasible", "provisional": True, "alternative": interval("11:15", "11:45"),
                           "collisions": [{"personId": "P-01", "overlap": interval("10:45", "11:15")}]},
        }

    def test_fresh_setup_reviews_the_original_then_requires_review_on_amendment(self):
        replay = self.replay
        task = {"id": "a", "logicalEventId": demo.EVENT, "progress": "open", "version": 2, "eventVersion": 1}
        original = {"configured": True, "version": 3, "scenarioNow": demo.INITIAL,
                    "items": [task, {"id": "b"}, {"id": "c"}]}
        reviewed = deepcopy(original)
        reviewed["items"][0]["reviewed"] = True
        amended = deepcopy(original)
        amended["items"][0].update(reviewed=False, reviews=[{}], overdue=True, dueBasis="local demo policy")
        amended["scenarioNow"] = demo.AMENDED_AT
        event = {"logicalEventId": demo.EVENT, "status": "active", "versionToken": "first", "history": [{"id": "original"}],
                 "current": {"id": "original", "interval": interval("09:00", "09:45")}}
        next_event = dict(event, versionToken="next", current={"id": "amendment", "interval": interval("10:30", "11:15")})
        current = {"items": [event], "version": 3}
        replay.work = Mock(side_effect=[{"configured": False}, original, original, reviewed, reviewed, amended, amended])
        replay.current = Mock(side_effect=[current, current, current, {"items": [next_event]}])
        replay.post = Mock()
        replay.read_planning = Mock(side_effect=[{"configured": False, "version": 6}, self.planning()])
        self.assertEqual(replay.fresh_through_conflict(), self.planning())
        actions = replay.post.call_args_list
        self.assertEqual([row.args[0] for row in actions], [
            "work/setup", "anchor/setup", "work/review", "anchor/declare", "work/clock", "planning/setup",
        ])
        self.assertEqual(actions[2].args[1]["currentVersionToken"], "first")
        self.assertEqual(actions[3].args[1]["relationship"], {"kind": "amends", "target": "original"})
        self.assertEqual(actions[3].args[1]["effectiveAt"], "2026-11-10T08:30:00Z")
        self.assertEqual(actions[4].args[1]["scenarioNow"], demo.AMENDED_AT)
        replay.work = Mock(return_value=amended)
        replay.post.reset_mock()
        with self.assertRaisesRegex(demo.DemoError, "fresh state"):
            replay.fresh_through_conflict()
        with self.assertRaisesRegex(demo.DemoError, "backwards"):
            replay.clock(demo.INITIAL)
        replay.post.assert_not_called()

    def test_proposals_match_current_inputs_and_only_acceptance_moves_the_local_event(self):
        replay = self.replay
        replay.actor = "reviewer"
        for decision in ["reject", "accept"]:
            before = self.planning()
            stale = {"id": "old", "status": "pending", "inputVersion": "old"}
            current = {"id": "new", "status": "pending", "inputVersion": "v1"}
            before["proposals"] = [stale]
            proposed = dict(before, version=8, proposals=[current, stale])
            after = deepcopy(proposed)
            after["decisions"] = [{"proposalId": "new", "decision": decision, "inputVersion": "v1",
                                   "actor": "reviewer", "recordedAt": demo.AMENDED_AT}]
            if decision == "accept":
                replay.training(after)["interval"] = interval("11:15", "11:45")
            replay.read_planning = Mock(side_effect=[before, proposed, after, after])
            replay.post = Mock()
            self.assertEqual(replay.decide(decision, verify_rejection=decision == "reject"), after)
            proposal, review = replay.post.call_args_list
            self.assertEqual(proposal, call("planning/propose", {"expectedVersion": 7}))
            self.assertEqual(review.args[0], "planning/decide")
            self.assertEqual(review.args[1]["proposalId"], "new")
            self.assertEqual(review.args[1]["expectedVersion"], 8)
            self.assertEqual(review.args[1]["decision"], decision)
            replay.post.reset_mock()
            self.assertEqual(replay.propose(proposed), (proposed, current))
            replay.post.assert_not_called()

    def test_cancellation_retires_the_fixed_event_and_preserves_the_local_plan(self):
        replay = self.replay
        view = self.planning()
        replay.training(view)["interval"] = interval("11:15", "11:45")
        view["assessment"] = {"status": "clear"}
        view["decisions"] = [{"decision": "accept", "actor": "test", "recordedAt": demo.AMENDED_AT, "inputVersion": "v1"}]
        retired = deepcopy(view)
        retired["inputs"]["events"] = [replay.training(retired)]
        history = [{"id": name} for name in ["original", "amendment", "cancellation"]]
        event = {"status": "active", "logicalEventId": demo.EVENT, "current": {"id": "amendment"}}
        done = dict(event, status="cancelled", current={}, history=history)
        replay.current = Mock(side_effect=[{"items": [event]}, {"items": [event], "version": 8},
                                           {"items": [done]}, {"items": [done]}])
        replay.read_planning = Mock(side_effect=[view, view, view, retired, retired])
        replay.work = Mock(side_effect=[view, {"items": [{"logicalEventId": demo.EVENT, "remindersActive": False,
                            "overdue": False, "reviewed": False, "instructionStatus": "cancelled"}]}])
        replay.post = Mock()
        self.assertEqual(replay.decide("accept"), view)
        replay.post.assert_not_called()
        self.assertEqual(replay.verify(), view)
        self.assertEqual(replay.cancel(), retired)
        declaration, clock = replay.post.call_args_list
        self.assertEqual(declaration.args[1]["relationship"], {"kind": "cancels", "target": "amendment"})
        self.assertEqual(declaration.args[1]["effectiveAt"], demo.CANCELLED_AT)
        self.assertEqual(clock.args[1]["scenarioNow"], demo.CANCELLED_AT)
        self.assertEqual(replay.verify(), retired)

    def test_all_stages_are_ordered_and_verify_is_read_only(self):
        replay = self.replay
        replay.login = Mock()
        replay.source = Mock(return_value=("synthetic note", {"id": "note"}))
        replay.verify = Mock(return_value=self.planning())
        stages = Mock()
        replay.fresh_through_conflict = stages.fresh
        replay.decide = stages.decide
        replay.cancel = stages.cancel
        replay.args.stage = "all"
        replay.run()
        self.assertEqual(stages.mock_calls, [call.fresh(), call.decide("reject", verify_rejection=True),
                                            call.decide("accept"), call.cancel()])
        self.assertEqual(replay.source.call_count, 6)
        report = replay.report()
        self.assertTrue(report["passed"])
        self.assertEqual(report["passedChecks"], 3)
        self.assertNotIn("synthetic note", json.dumps(report))
        self.assertFalse(replay.report("interrupted")["passed"])
        stages.reset_mock()
        replay.args.stage = "verify"
        replay.run()
        self.assertEqual(stages.mock_calls, [])
        self.assertEqual(replay.verify.call_count, 2)

    def test_command_line_rejects_nonlocal_origins_and_reports_failed_checks(self):
        output = self.enterContext(patch.object(sys, "stdout", new_callable=io.StringIO))
        self.enterContext(patch.object(sys, "stderr", new=io.StringIO()))
        constructor = self.enterContext(patch.object(demo, "Replay"))
        for origin in ["https://127.0.0.1:1234", "http://example.invalid:8080", "http://localhost",
                       "http://127.0.0.1:1234/path"]:
            with patch.object(sys, "argv", ["replay", "--base-url", origin]), self.assertRaises(SystemExit):
                demo.main()
        constructor.assert_not_called()
        constructor.return_value.run.side_effect = demo.DemoError("incomplete")
        constructor.return_value.report.return_value = {"passed": False}
        with patch.object(sys, "argv", ["replay", "--base-url", self.origin]):
            self.assertEqual(demo.main(), 1)
        constructor.return_value.report.assert_called_once_with("incomplete")
        self.assertFalse(json.loads(output.getvalue())["passed"])
