# Install OTIS with Helm

This is one Helm release for a **dedicated Kubernetes 1.33+ namespace with Istio**.
Use either this chart or the [UDS bundle](../uds/README.md) in a namespace.
The local chart dependencies share the same workload templates. No UDS operator
or Zarf package is required for this installation. The application uses its
existing `uds` security profile, which requires OIDC, verified IMAP TLS and
mesh mTLS for OpenSearch. Only the web service has an external route.

## Prepare the environment

- Use an injection-enabled namespace with Istio CNI, native sidecars for Jobs,
  v1 Istio security and networking resources, and a CNI enforcing NetworkPolicy.
  The namespace receives strict mTLS and default-deny network policies. Allow
  no unrelated workloads or additional ingress policies there. Verify that
  all application pods receive proxies. The OpenSearch security plugin is
  disabled inside this boundary. **Do not expose port 9200 or 8081**.
- Supply an existing Istio HTTPS Gateway, a matching certificate, internal DNS
  and an OIDC client. The redirect URI is
  `https://<server.common.host>.<server.common.domain>/auth/callback`.
  Map full group paths into the ID token. Use distinct admin and viewer groups.
  Provision station assignments before opening access. Test with both roles.
- The chart assumes cluster.local service DNS, CoreDNS, istiod on port 15012,
  and fixed private IPv4 addresses outside the pod network for IMAP and the
  OIDC provider. The issuer's discovery, key and token endpoints must be
  reachable via that address on 443. Match each DNS name to its address and
  trusted certificate. Check platform-specific DNS and egress rules first.
- Provide a Linux node pool matching `global.architecture` and a default RWO
  storage class or `search.common.storageClass`. Check node requirements in
  the [search deployment guide](../uds/README.md#pinned-first-target). The
  single search node and the leased server are **not highly available**.
  Plan a maintenance window for updates. Keep capacity for the model,
  retained evidence, derived documents, backups and index growth.
- Build and scan the four [application images](../uds/README.md#connected-preparation-and-build)
  for the target architecture. Pin approved registry digests in the release
  values. The default OpenSearch image needs a writable installation directory
  for its startup script. Verify this exception with the target security policy.
  A hardened replacement requires runtime validation with the same data path,
  UID, cache, plugins and inference model. The chart does not install a demo
  mailbox, calendar, IdP or separate smoke-test image.

Create these Secrets through the target secret manager in the release namespace.
Keep credentials, session material and private release files out of Git.
The encrypted session store requires the same key after recovery.

| Default Secret | Keys |
| --- | --- |
| parse-command-oidc-client | `secret` for the confidential client |
| parse-command-sso | `session-key` (exactly 32 raw bytes), `ca.pem` (issuer trust root) |
| parse-command-imap | `password` and `ca.crt` (mail trust root) |

Change `global.secretRevision` after rotation so Helm restarts the server.
The mailbox must allow verified implicit TLS with password authentication.
Exchange Online OAuth is outside this adapter. Configure administrator-approved
`sourceRouting` only if every receipt from that mailbox has the same applicability.

## Build and check

From the repository root use Helm v3.19 and Python 3 with PyYAML.
The example uses unreachable addresses and zero digests for rendering.
The values schema is generated from the shared intake contract. Check it
and rebuild the three local dependencies after changing any child chart.

```sh
python3 deploy/helm/tools/generate_schema.py --check
python3 deploy/helm/tools/test_release.py
helm dependency build deploy/helm/otis --skip-refresh
helm lint deploy/helm/otis --strict -n otis -f deploy/helm/example.yaml
helm package deploy/helm/otis --destination deploy/helm
helm template otis deploy/helm/otis-0.1.0.tgz -n otis -f deploy/helm/example.yaml
```

Copy `example.yaml` to the ignored `deploy/helm/local-values.yaml` and replace
all site inputs. The installer needs permission to read its namespace labels.
Use server-side dry run to check admission and sidecar policy on the intended
cluster before applying the chart.

```sh
helm upgrade --install otis deploy/helm/otis-0.1.0.tgz --kube-context "$OTIS_CONTEXT" \
  -n otis -f deploy/helm/local-values.yaml --dry-run=server
helm upgrade --install otis deploy/helm/otis-0.1.0.tgz --kube-context "$OTIS_CONTEXT" \
  -n otis -f deploy/helm/local-values.yaml --wait --wait-for-jobs --timeout 25m
helm test otis --kube-context "$OTIS_CONTEXT" -n otis --logs --timeout 3m
```

The revision-specific bootstrap Job waits for search health, installs templates
and verifies real offline inference. It runs during installation so the API's
readiness check can complete before Helm finishes waiting. The test Job reuses
the bootstrap image to check the web proxy, readiness and HTTP 401 for an
anonymous profile read. It never signs in or sends mail.

## Connect monitoring

Metrics collection and trace export are independently opt-in. To enable
both, customize [monitoring.example.yaml](monitoring.example.yaml) and add
it as a second values file to the render, dry run and upgrade commands
above. Omit either section to disable that integration. Both collectors
must participate in the mesh with strict mutual TLS.

For metrics, install the Prometheus Operator CRDs and configure Prometheus
to select PodMonitors and PrometheusRules in the OTIS namespace. Match
`operatorRelease` to the configured selector. Set the scraper namespace,
pod `app` label and service account to the actual Prometheus workload.
Provide a dedicated Secret in the OTIS namespace named by `tokenSecret`.
Store a random 32 to 128 character URL-safe bearer token under key `token`.
For example, generate one with `openssl rand -hex 32` and provision it
through the site's secret manager. Keep the value out of Helm and logs.
Grant the operator access to that Secret. Increment `global.secretRevision`
when rotating it so the API reloads the token.

The chart permits that scraper identity to read `GET /internal/metrics`
on the API pods. Check for `up{job="otis"} == 1`, verify that all five
[rules](otis/files/otis.rules.yml) load and exercise notification delivery
in staging. Set `requireInference` only where inference is mandatory.
A missing scrape target will not produce an `up` series. Also check
target discovery after every rollout.

For traces, configure the collector Service and its backing pods' `app`
label in the indicated namespace. Permit the OTIS server identity at the
collector. The API sends batched OTLP/HTTP protobuf requests to the
in-mesh Service on port 4318 at `/v1/traces`. Verify that a request to
a normal API route produces an `otis-server` span with the same trace
and span IDs as its JSON log. The span includes a route template and
response status. Probe traffic, query strings, payloads and account
identifiers are excluded. Configure retention and access at the collector.

## Accept, monitor and recover

Confirm the external TLS chain, OIDC login, role separation, station scope,
logout and session expiry. Deliver an authorized synthetic message to the
test mailbox. Verify receipt, parser and publication counts, the three search
modes, original evidence and review persistence after a restart. Readiness
alone cannot prove working IMAP, indexing or OIDC. Monitor application logs,
poll and publication lag, access denials, resource pressure, search disk
watermarks and bootstrap failures. Exercise a backup restore before cutover.

Snapshot all indices, including hidden custody and state, and preserve the
session key and release digests before upgrading. The search PVC is retained
on uninstall. Set `search.config.storage.existingClaim` for an existing claim.
A Helm rollback changes workload manifests only. For compatible state use
`helm rollback otis REVISION --kube-context "$OTIS_CONTEXT" -n otis --wait`.
If mappings or state changed, stop writers and restore a matching snapshot
and application release in isolation. Verify custody, account scope and
source identity before resuming mail intake. See the
[state adoption procedure](../uds/README.md#state-adoption-and-recovery).
