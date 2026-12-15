#!/usr/bin/env python3
"""Inject a unique administrative notice into the local demo and verify its custody."""

import argparse
import hashlib
import json
import sys
import time
import urllib.request
import uuid
from urllib.error import HTTPError

from mail import deliver, make_message


def verify(args):
    origin = f"http://127.0.0.1:{args.web_port}"
    http = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def api(path, data=None):
        request = urllib.request.Request(
            origin + path, data=None if data is None else json.dumps(data).encode(),
            headers={"Content-Type": "application/json", "Origin": origin},
        )
        with http.open(request, timeout=10) as response:
            return json.load(response)

    if api("/auth/session").get("mode") != "local_demo":
        raise RuntimeError("Use an isolated local demo with automatic login")
    if not api("/api/v1/source/status").get("modelReady"):
        raise RuntimeError("Deploy the local embedding model before sending a test message")

    marker = "library" + uuid.uuid4().hex[:12]
    body = (
        "MSGID/OPTASK GENERAL/MIL-STD-6040(SERIES)/B.1.01.12/EXAMPLE UNIT/1/"
        "20260101T120000Z/-/-/USA/UNCLASSIFIED//\n"
        "PERIOD/011200ZJAN2026/UFN//\n"
        f"GENTEXT/MEETING/{marker} Reading room meeting. Bring notebooks.//\n"
    ).encode()
    digest = "sha256:" + hashlib.sha256(body).hexdigest()
    deliver(args, make_message(body, "SUBJ: Reading room " + marker))
    pending = ["keyword", "semantic", "hybrid"]
    deadline = time.monotonic() + args.timeout
    key = None
    while pending and time.monotonic() < deadline:
        mode = pending[0]
        try:
            result = api("/api/v1/messages/search", {"mode": mode, "query": marker + " reading room"})
        except HTTPError as error:
            # A pending embedding can temporarily interrupt model-backed reads.
            # Keep the original deadline and never repeat the SMTP delivery.
            if error.code != 429 and not (error.code == 503 and mode in ("semantic", "hybrid")):
                raise
            error.close()
            print(f"Retrying {mode} search after HTTP {error.code}", file=sys.stderr)
            time.sleep(1)
            continue
        matches = [row["sourceMessageId"] for row in result["messages"]
                   if row["sourceMessageId"].split("@")[0] == digest]
        if not matches:
            time.sleep(2)
            continue
        if len(matches) != 1 or (key and matches[0] != key) or result["meta"]["executedMode"] != mode:
            raise RuntimeError(f"Unexpected {mode} result or source revision")
        key = matches[0]
        pending.pop(0)
    if pending:
        raise RuntimeError(f"Timed out waiting for {pending[0]} search for {marker}")
    detail = api("/api/v1/messages/detail", {"key": key})["messages"][0]
    if detail["rawText"].encode() != body or detail["processingStatus"] != "parsed":
        raise RuntimeError("Parsed source does not match the original synthetic body")
    print(json.dumps({"verified": ["smtp", "imap", "keyword", "semantic", "hybrid", "rawText"],
                      "marker": marker, "key": key}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.set_defaults(host="127.0.0.1")
    parser.add_argument("--smtp-port", type=int, default=1025)
    parser.add_argument("--web-port", type=int, default=8080)
    parser.add_argument("--timeout", type=int, default=120)
    try:
        verify(parser.parse_args())
    except HTTPError as error:
        raise SystemExit(f"Demo API failed with HTTP {error.code} on {error.url}") from error
