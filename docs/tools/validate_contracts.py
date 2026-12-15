#!/usr/bin/env python3
"""Check the local schema registry, contract references and public synthetic cases."""
import argparse
import json
import re
from pathlib import Path
from urllib.request import Request, ProxyHandler, build_opener

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[2]
SCHEMAS = ROOT / "docs/schemas"


def invalid(value):
    raise ValueError(f"Non-JSON numeric constant {value}")


def unique(entries):
    result = {}
    for key, value in entries:
        if key in result:
            raise ValueError(f"Duplicate JSON key {key}")
        result[key] = value
    return result


def parse(text):
    return json.loads(text, parse_constant=invalid, object_pairs_hook=unique)


def references(value):
    if isinstance(value, dict):
        if "$ref" in value:
            yield value["$ref"]
        for item in value.values():
            yield from references(item)
    elif isinstance(value, list):
        for item in value:
            yield from references(item)


class Contracts:
    def __init__(self):
        if not {"date-time", "uri"}.issubset(FormatChecker().checkers):
            raise RuntimeError("Install docs/tools/requirements-validation.txt for date-time and URI validation")
        self.catalog = parse((SCHEMAS / "catalog.json").read_text())
        self.version = self.catalog["version"]
        self.base = f"urn:otis:contracts:{self.version}:"
        self.registry = Registry()
        self.schemas = {}
        for path in sorted(SCHEMAS.glob("*.schema.json")):
            schema = parse(path.read_text())
            Draft202012Validator.check_schema(schema)
            name = schema["$id"]
            if name in self.schemas or self.catalog["resources"].get(name) != path.name:
                raise ValueError(f"Duplicate or unregistered schema {path.name}")
            if name.startswith("urn:otis:") and (
                not name.startswith(self.base) or schema.get("x-version") != self.version
            ):
                raise ValueError(f"Wrong schema version in {path.name}")
            self.registry = self.registry.with_resource(name, Resource.from_contents(schema))
            self.schemas[name] = schema
        if self.schemas.keys() != self.catalog["resources"].keys():
            raise ValueError("Schema catalog has stale entries")
        self.check(self.base + "catalog", self.catalog)
        for name, schema in self.schemas.items():
            resolver = self.registry.resolver(name)
            for reference in references(schema):
                resolver.lookup(reference)
        resolver = self.registry.resolver()
        for pair in self.catalog["http"].values():
            for ref in pair.values():
                if ref is not None:
                    resolver.lookup(ref)
        for ref in [self.catalog["httpError"], *self.catalog["cli"].values()]:
            resolver.lookup(ref)
        connect = self.catalog["connect"]
        for method in self.schemas[connect]["x-methods"].values():
            for ref in method.values():
                resolver.lookup(connect + ref)
        for path, ref in self.catalog["documents"].items():
            self.check(ref, parse((ROOT / path).read_text()))
        self.check_routes()

    def check_routes(self):
        router = (ROOT / "backend/crates/parse-command-server/src/http.rs").read_text()
        routes = self.catalog["http"]
        for path in re.findall(r'\.route\(\s*"([^"]+)"', router):
            if path in {"/api/metrics", "/internal/metrics", "/auth/login", "/auth/callback", "/__ark/mock-login"}:
                continue  # Prometheus, redirects, HTML or form encoding.
            pattern = re.escape(path).replace(re.escape("{operation}"), "[^/]+")
            if not any(re.fullmatch(pattern, route.split(" ", 1)[1]) for route in routes):
                raise ValueError(f"Missing JSON contract for {path}")

    def check(self, reference, value, *, valid=True):
        validator = Draft202012Validator({"$ref": reference}, registry=self.registry,
                                         format_checker=FormatChecker())
        error = next(validator.iter_errors(value), None)
        if valid and error:
            # Do not copy a message, credential or full response into build logs.
            raise ValueError(f"{reference} at {error.json_path} failed {error.validator}")
        if not valid and not error:
            raise ValueError(f"{reference} accepted an invalid sample")


def cases(contracts):
    examples = parse((SCHEMAS / "examples/contracts.json").read_text())
    for case in examples:
        if "route" in case:
            reference = contracts.catalog["http"][case["route"]][case["side"]]
        else:
            reference = contracts.base + case["contract"]
        contracts.check(reference, case["value"], valid=case["valid"])
    config = parse((ROOT / "backend/config/demo-intake.json").read_text())
    for patch in ({"password": "forbidden"}, {"port": 65536}, {"host": "remote.invalid"},
                  {"sourceRouting": {"policyId": "approved", "commandIds": ["office"]},
                   "demo_fixture_assignments": True}):
        contracts.check(contracts.base + "intake-config", {**config, **patch}, valid=False)
    return len(examples) + 4


def live(contracts, port):
    """Validate local reads only. Never follow a redirect or use a system proxy."""
    from urllib.request import HTTPRedirectHandler

    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None

    http = build_opener(ProxyHandler({}), NoRedirect())
    origin = f"http://127.0.0.1:{port}"
    count = 0

    def check(route, data=None):
        nonlocal count
        method, path = route.split()
        pair = contracts.catalog["http"][route]
        if pair["input"]:
            contracts.check(pair["input"], data)
        body = None if data is None else json.dumps(data).encode()
        req = Request(origin + path, body, {"Content-Type": "application/json", "Origin": origin}, method=method)
        with http.open(req, timeout=12) as response:
            value = parse(response.read())
        contracts.check(pair["output"], value)
        count += 1
        return value

    if check("GET /auth/session")["mode"] != "local_demo":
        raise ValueError("Live contract checks require a local demo")
    for path in ("api/health", "api/ready", "api/v1/auth/session", "api/v1/responsibilities",
                 "api/v1/account/commands", "api/v1/source/status", "api/v1/recommendations",
                 "api/v1/message-drafts"):
        reply = check("GET /" + path)
        if path == "api/v1/auth/session" and reply.get("planningDemo"):
            check("POST /api/v1/work/list", {})
            history = check("POST /api/v1/anchor/current", {})
            if history["configured"] and history["items"]:
                check("POST /api/v1/planning/read", {})
            check("POST /api/v1/messages/timeline",
                  {"from": "2026-11-10T00:00:00Z", "to": "2026-11-11T00:00:00Z"})
    for path in ("settings/get", "watch-context/get",
                 "notifications/list", "commands/list", "messages/options"):
        check("POST /api/v1/" + path, {})
    if check("POST /api/v1/settings/preferences", {}).get("deskNetwork"):
        check("POST /api/v1/xnet/list", {})
    check("POST /api/v1/changes/list", {"since": "2026-01-01T00:00:00Z", "until": "2026-01-02T00:00:00Z"})
    check("POST /api/v1/messages/timeline", {"from": "2026-01-01T00:00:00Z", "to": "2026-01-02T00:00:00Z"})
    check("POST /api/v1/messages/search", {"query": "library", "mode": "keyword"})
    rows = check("POST /api/v1/messages/list", {})["messages"]
    if rows:
        for op in ("messages/detail", "messages/evidence", "summary"):
            check("POST /api/v1/" + op, {"key": rows[0]["sourceMessageId"]})
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--demo-port", type=int, help="also check reads on an isolated loopback demo")
    args = parser.parse_args()
    contracts = Contracts()
    print(json.dumps({"version": contracts.version, "schemas": len(contracts.schemas),
                      "http": len(contracts.catalog["http"]),
                      "connect": len(contracts.schemas[contracts.catalog["connect"]]["x-methods"]),
                      "cases": cases(contracts), "live": live(contracts, args.demo_port) if args.demo_port else 0}))


if __name__ == "__main__":
    main()
