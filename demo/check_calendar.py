#!/usr/bin/env python3
"""Exercise a synthetic create, replacement and read-only week viewer on loopback."""
import argparse
import json
from http.client import HTTPConnection
from pathlib import Path
import uuid


def request(port, path, method="GET", body=None):
    """Never use proxy environment variables or follow redirects."""
    connection = HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        headers = {"Origin": f"http://127.0.0.1:{port}"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        connection.request(method, path, None if body is None else json.dumps(body), headers)
        response = connection.getresponse()
        raw = response.read(4_194_305)
        if len(raw) > 4_194_304:
            raise RuntimeError("Local calendar exceeded the test size limit")
        return response.status, raw.decode("utf-8")
    finally:
        connection.close()


def verify(web_port, viewer_port):
    status, session = request(web_port, "/auth/session")
    if status != 200 or json.loads(session).get("mode") != "local_demo":
        raise RuntimeError("Use a signed-in local auto-role demo")
    status, page = request(viewer_port, "/")
    if status != 200 or 'id="grid"' not in page:
        raise RuntimeError("Start the local calendar viewer first")
    status, _ = request(viewer_port, "/events.ics", "PROPFIND")
    if status not in (403, 405):
        raise RuntimeError("Calendar proxy did not reject a non-read method")

    route = "/api/v1/calendar/outlook-sync"
    samples = Path(__file__).resolve().parents[1] / "docs/schemas/examples/contracts.json"
    sample = next(item["value"]["ics"] for item in json.loads(samples.read_text())
                  if item.get("route") == "POST " + route and item["valid"] and item["side"] == "input")
    uid = f"test-{uuid.uuid4().hex}@example.test"
    for operation, title in (("created", "Library test"), ("updated", "Library rescheduled")):
        ics = sample.replace("UID:library", "UID:" + uid).replace("Reading room", title)
        status, body = request(web_port, route, "POST", {"ics": ics})
        if status != 200 or json.loads(body).get(operation) != 1:
            raise RuntimeError(f"Expected one event {operation}, got HTTP {status}")
        status, data = request(viewer_port, "/events.ics")
        events = [event.split("END:VEVENT")[0] for event in data.split("BEGIN:VEVENT")[1:]
                  if "UID:" + uid in event]
        if status != 200 or len(events) != 1 or "SUMMARY:" + title not in events[0]:
            raise RuntimeError("Viewer did not return the current version exactly once")
    return {"uid": uid, "verified": ["created", "updated", "read-only viewer"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web-port", type=int, default=8080)
    parser.add_argument("--viewer-port", type=int, default=8523)
    args = parser.parse_args()
    print(json.dumps(verify(args.web_port, args.viewer_port)))
