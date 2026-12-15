"""Offline chart conformance, bootstrap ordering and Helm smoke-test checks."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import yaml

HELM = Path(__file__).resolve().parents[1]
CHART = HELM / "otis"
sys.path.insert(0, str(CHART / "files"))
import smoke


def helm(*args, success=True):
    result = subprocess.run(["helm", *map(str, args)], capture_output=True, text=True)
    if success != (result.returncode == 0):
        raise AssertionError(f"helm {args} exited {result.returncode}: {result.stderr[:1200]}")
    return result.stdout if success else result.stderr


def render(chart, *args, namespace="otis", success=True):
    result = helm("template", "otis", chart, "-n", namespace, "-f", HELM / "example.yaml",
                  *args, success=success)
    if not success:
        return result
    docs = [d for d in yaml.safe_load_all(result) if d]
    objects = {(d["kind"], d["metadata"]["name"]): d for d in docs}
    if len(objects) != len(docs):
        raise AssertionError("Duplicate object name")
    return objects


class Release(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        helm("dependency", "build", CHART, "--skip-refresh")
        helm("lint", CHART, "--strict", "-n", "otis", "-f", HELM / "example.yaml")
        helm("package", CHART, "--destination", temp.name)
        cls.package = next(Path(temp.name).glob("*.tgz"))
        cls.resources = render(cls.package)

    def test_workloads(self):
        docs = self.resources
        self.assertEqual(len(docs), 27)
        self.assertFalse(any(kind == "Secret" for kind, _ in docs))
        for (kind, _), obj in docs.items():
            if kind not in {"StatefulSet", "Job", "Deployment"}:
                continue
            pod = obj["spec"]["template"]["spec"]
            self.assertFalse(pod["automountServiceAccountToken"])
            self.assertTrue(pod["securityContext"]["runAsNonRoot"])
            self.assertIn(("ServiceAccount", pod["serviceAccountName"]), docs)
            self.assertEqual(pod["nodeSelector"]["kubernetes.io/arch"], "arm64")
            for container in pod["containers"] + pod.get("initContainers", []):
                self.assertRegex(container["image"], r"@sha256:[a-f0-9]{64}$")
                context = container["securityContext"]
                self.assertEqual(context["capabilities"]["drop"], ["ALL"])
                self.assertFalse(context["allowPrivilegeEscalation"])
                if kind != "StatefulSet":
                    self.assertTrue(context["readOnlyRootFilesystem"])
        server = docs["Deployment", "parse-command-server"]["spec"]
        self.assertEqual(server["strategy"]["type"], "Recreate")
        self.assertEqual(server["replicas"], 1)
        container = server["template"]["spec"]["containers"][0]
        env = {row["name"]: row.get("value") for row in container["env"]}
        self.assertEqual(env["PARSE_COMMAND_AUTH_MODE"], "oidc")
        self.assertEqual(env["PARSE_COMMAND_PUBLIC_URL"], "https://otis.example.invalid")
        self.assertEqual(env["PARSE_COMMAND_REQUIRE_STATION_ASSIGNMENT"], "true")
        self.assertEqual(env["PARSE_COMMAND_OIDC_ISSUER"], "https://identity.example.invalid/realms/otis")
        self.assertEqual(container["readinessProbe"]["httpGet"]["path"], "/api/ready")
        intake = json.loads(docs["ConfigMap", "parse-command-server"]["data"]["config.json"])
        self.assertEqual(intake["transport"], "tls")
        self.assertEqual(intake["opensearch_url"], env["PARSE_COMMAND_OPENSEARCH_URL"])
        self.assertEqual(docs["PersistentVolumeClaim", "parse-command-search"]["metadata"]
                         ["annotations"]["helm.sh/resource-policy"], "keep")

    def test_bootstrap_precedes_readiness_and_job_template_is_replaceable(self):
        job = self.resources["Job", "parse-command-bootstrap-1"]
        self.assertNotIn("helm.sh/hook", job["metadata"].get("annotations", {}))
        wait = job["spec"]["template"]["spec"]["initContainers"][0]
        self.assertEqual(wait["name"], "wait-for-search")
        compile(wait["args"][0], "wait-for-search", "exec")
        hook = self.resources["Job", "parse-command-smoke"]
        self.assertEqual(hook["metadata"]["annotations"]["helm.sh/hook"], "test")
        check = hook["spec"]["template"]["spec"]["containers"][0]
        self.assertEqual(check["image"], wait["image"])
        self.assertEqual(check["args"][0].strip(), Path(smoke.__file__).read_text().strip())

    def test_network(self):
        docs = self.resources
        self.assertEqual(docs["PeerAuthentication", "otis"]["spec"]["mtls"]["mode"], "STRICT")
        self.assertEqual(docs["NetworkPolicy", "otis-default-deny"]["spec"]["podSelector"], {})
        for service, callers in [("search", ["server", "bootstrap"]), ("server", ["ui"])]:
            rule = docs["AuthorizationPolicy", "parse-command-" + service]["spec"]["rules"][0]
            self.assertEqual(rule["from"][0]["source"]["principals"],
                             ["cluster.local/ns/otis/sa/parse-command-" + name for name in callers])
        self.assertEqual(docs["VirtualService", "otis"]["spec"]["http"][0]["route"][0]
                         ["destination"]["host"], "web.otis.svc.cluster.local")
        server = docs["NetworkPolicy", "parse-command-server"]["spec"]
        self.assertEqual([(p["to"][0]["ipBlock"]["cidr"], p["ports"][0]["port"])
                          for p in server["egress"][1:]], [("10.40.0.25/32", 993), ("10.40.0.26/32", 443)])

    def test_upgrade_and_existing_storage(self):
        docs = render(self.package, "--is-upgrade", "--kube-version", "1.36.4", "--set",
                      "global.architecture=amd64,search.config.storage.existingClaim=restored",
                      "--set-string", "global.secretRevision=42")
        self.assertNotIn(("PersistentVolumeClaim", "parse-command-search"), docs)
        pod = docs["StatefulSet", "opensearch"]["spec"]["template"]["spec"]
        self.assertEqual(pod["volumes"][0]["persistentVolumeClaim"]["claimName"], "restored")
        for (kind, _), obj in docs.items():
            if kind in {"StatefulSet", "Job", "Deployment"}:
                self.assertEqual(obj["spec"]["template"]["spec"]["nodeSelector"]
                                 ["kubernetes.io/arch"], "amd64")
        self.assertEqual(docs["Deployment", "parse-command-server"]["spec"]["template"]
                         ["metadata"]["annotations"]["otis/secret-revision"], "42")

    def test_monitoring_is_opt_in_and_scoped_to_the_collector(self):
        self.assertNotIn(("PodMonitor", "otis"), self.resources)
        self.assertNotIn(("PrometheusRule", "otis"), self.resources)
        docs = render(self.package, "-f", HELM / "monitoring.example.yaml")
        self.assertFalse(any(kind == "Secret" for kind, _ in docs))
        pod = docs["Deployment", "parse-command-server"]["spec"]["template"]["spec"]
        env = {item["name"]: item.get("value") for item in pod["containers"][0]["env"]}
        self.assertEqual(env["OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"],
                         "http://otel-collector.monitoring.svc.cluster.local:4318/v1/traces")
        self.assertEqual(env["PARSE_COMMAND_METRICS_TOKEN_FILE"], "/etc/parse-command/metrics/token")
        secret = next(v["secret"] for v in pod["volumes"] if v["name"] == "metrics")
        self.assertEqual(secret, {"secretName": "otis-metrics", "items": [{"key": "token", "path": "token"}]})
        target = docs["PodMonitor", "otis"]["spec"]["podMetricsEndpoints"][0]
        self.assertEqual(target["authorization"]["credentials"], {"name": "otis-metrics", "key": "token"})
        self.assertFalse(target["followRedirects"])
        self.assertEqual(target["path"], "/internal/metrics")
        self.assertEqual(target["port"], pod["containers"][0]["ports"][0]["name"])
        self.assertEqual({r["targetLabel"]: r["replacement"] for r in target["relabelings"]},
                         {"job": "otis", "inference": "required"})
        self.assertEqual(docs["PrometheusRule", "otis"]["spec"],
                         yaml.safe_load((CHART / "files/otis.rules.yml").read_text()))
        rules = docs["AuthorizationPolicy", "parse-command-server"]["spec"]["rules"]
        self.assertEqual(rules[0]["to"][0]["operation"]["notPaths"], [target["path"]])
        self.assertEqual(rules[1]["from"][0]["source"]["principals"],
                         ["cluster.local/ns/monitoring/sa/prometheus"])
        self.assertEqual(rules[1]["to"][0]["operation"],
                         {"ports": ["8081"], "methods": ["GET"], "paths": [target["path"]]})
        policy = docs["NetworkPolicy", "parse-command-server"]["spec"]
        for rule, peers, app, port in [(policy["ingress"][-1], "from", "prometheus", 8081),
                                       (policy["egress"][-1], "to", "otel-collector", 4318)]:
            self.assertEqual(rule["ports"], [{"port": port, "protocol": "TCP"}])
            self.assertEqual(rule[peers], [{"namespaceSelector": {"matchLabels": {
                "kubernetes.io/metadata.name": "monitoring"}}, "podSelector": {"matchLabels": {"app": app}}}])
        for key in ["metrics.serviceAccount=*", "metrics.token=cleartext", "traces.service=external.invalid"]:
            render(self.package, "-f", HELM / "monitoring.example.yaml", "--set",
                   "server.config.monitoring." + key, success=False)

    def test_unsafe_inputs_rejected(self):
        cases = ["ui.image=example:latest", "search.bootstrapImage=untagged",
                 "server.config.intake.transport=plaintext_demo",
                 "server.config.intake.password=example", "server.config.intake.arrival_network=LOW",
                 "server.config.intake.demo_fixture_assignments=true", "server.common.imapPort=143",
                 "server.config.intake.opensearch_url=http://other:9200",
                 "server.config.intake.tls_ca=/tmp/ca", "server.common.issuer=http://idp.internal",
                 "server.config.requireStationAssignment=false", "server.config.legacyStorage=true",
                 "server.config.stateIndex=.parse-command-custody-v1",
                 "search.config.releaseJob=false", "mesh.issuerCidr=0.0.0.0/0",
                 "mesh.imapCidr=10.40.0.25/24", "mesh.imapCidr=10.1.1.999/32",
                 "mesh.serviceAccount=*", "global.architecture=unknown"]
        for case in cases:
            with self.subTest(case=case):
                self.assertIn("Error:", render(self.package, "--set", case, success=False))
        render(self.package, namespace="default", success=False)
        render(self.package, "--kube-version", "1.30.4", success=False)
        helm("template", "otis", self.package, "-n", "otis", success=False)


class Smoke(unittest.TestCase):
    def test_ready_and_authentication(self):
        for model, status, valid in [(True, 401, True), (False, 401, False), (True, 200, False),
                                     (True, 302, False)]:
            with self.subTest(model=model, status=status), patch.object(
                    smoke.http.client, "HTTPConnection") as conn:
                ready = json.dumps({"publicationReady": True, "modelReady": model}).encode()
                conn.return_value.getresponse.side_effect = [
                    Mock(status=code, read=Mock(return_value=body))
                    for code, body in [(200, b"ok"), (200, ready), (status, b"")]
                ]
                if valid:
                    smoke.main()
                    self.assertEqual([call.args[1] for call in conn.return_value.request.call_args_list],
                                     ["/healthz", "/api/ready", "/api/v1/auth/session"])
                else:
                    with self.assertRaises(SystemExit):
                        smoke.main()


if __name__ == "__main__":
    unittest.main()
