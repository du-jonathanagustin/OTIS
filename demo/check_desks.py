#!/usr/bin/env python3
"""Verify the two fictional demo mailboxes and the notice workflow on loopback."""
import argparse
import json
import time
import uuid

from demo_http import request
from xnet_mail import deliver, messages, selections


def verify(web_port, smtp_port, timeout):
    def post(path, body=None):
        status, raw = request(web_port, "/api/v1/" + path, "POST", body or {})
        if status != 200:
            raise RuntimeError(f"{path} failed with HTTP {status}")
        return json.loads(raw)

    def active():
        return [row for row in post("xnet/list")["items"]
                if row["clearedAt"] is None and row["payload"]["shipId"] == "demo-meridian"]

    status, session = request(web_port, "/auth/session")
    if status != 200 or json.loads(session).get("mode") != "local_demo":
        raise RuntimeError("Use a signed-in local auto-role demo")
    saved = post("settings/preferences")
    if saved.get("deskNetwork") not in ("LOW", "HIGH", "ALL"):
        raise RuntimeError("Enable the two local fictional mailboxes first")

    def desk(value):
        if post("settings/save-preferences", {**saved, "deskNetwork": value})["deskNetwork"] != value:
            raise RuntimeError("Desk selection did not persist")

    marker = "reading" + uuid.uuid4().hex[:14]
    deadline = time.monotonic() + timeout

    def wait_for(description, read):
        while time.monotonic() < deadline:
            value = read()
            if value:
                return value
            time.sleep(1)
        raise RuntimeError(f"Timed out waiting for {description} for {marker}")

    def search(label, expected):
        result = post("messages/search", {"query": marker, "mode": "keyword"})
        keys = [row["sourceMessageId"] for row in result["messages"] if marker in json.dumps(row)]
        if not keys:
            return []
        if len(keys) > expected or any(result["meta"]["arrivalNetworks"][key] != [label] for key in keys):
            raise RuntimeError("The selected desk returned an unexpected message")
        return keys if len(keys) == expected else []

    try:
        desk("LOW")
        if active():
            raise RuntimeError("Use an isolated demo with no open notices for demo-meridian")
        deliver(messages(selections(), marker), smtp_port)
        wait_for("a LOW message", lambda: search("LOW", 1))
        notices = wait_for("the two-message notice", lambda: [
            item for item in active() if item["payload"]["count"] == 2
        ])
        notice = notices[0]
        fields = {"shipId", "count", "highestPrecedence", "firstWaitingAt", "latestWaitingAt"}
        if set(notice["payload"]) != fields or notice["payload"]["highestPrecedence"] != "IMMEDIATE":
            raise RuntimeError("Unexpected notice fields or aggregate priority")
        if not notice["unread"] or marker in json.dumps(notice):
            raise RuntimeError("Unexpected notice state or content")
        post("xnet/acknowledge", {"id": notice["id"], "shipId": "demo-meridian", "version": notice["version"]})
        acknowledged = active()
        if len(acknowledged) != 1 or acknowledged[0]["unread"] or not acknowledged[0]["acknowledgedAt"]:
            raise RuntimeError("Acknowledgement was not persisted")
        desk("HIGH")
        keys = wait_for("both HIGH messages", lambda: search("HIGH", 2))
        for key in keys:
            detail = post("messages/detail", {"key": key})
            if marker not in detail["messages"][0]["rawText"]:
                raise RuntimeError("Unexpected original message")
            if not post("xnet/opened", {"key": key})["copied"]:
                raise RuntimeError("The demo failed to record an open")
        desk("LOW")
        history = post("xnet/list")["items"]
        if not any(row["id"] == notice["id"] and row["clearedAt"] for row in history):
            raise RuntimeError("Completed notice did not move to history")
        return {"marker": marker, "verified": ["LOW", "HIGH", "notice", "acknowledged", "cleared"]}
    finally:
        desk(saved["deskNetwork"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web-port", type=int, default=8080)
    parser.add_argument("--smtp-port", type=int, default=1025)
    parser.add_argument("--timeout", type=int, default=120)
    args = parser.parse_args()
    print(json.dumps(verify(args.web_port, args.smtp_port, args.timeout)))
