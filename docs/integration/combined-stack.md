# Parse Command combined stack

> Current authentication, settings and state migration are defined in [Settings, OIDC and hidden state](settings-oidc.md).

See the [architecture overview](architecture.md) for the Compose data flows and
the separate Kubernetes/UDS Core deployment layers.

The root Compose project contains `parse-command-server` (Rust), `web`
(React static assets and same-origin Nginx proxy), and CPU-only OpenSearch.
The SMTP/IMAP demo is a separate Compose project with independent mail volumes.
Go source is retained for reference/rollback; the deployed application runs Rust.

## Start

Prepare model/native assets using the [search runbook](../../backend/search/README.md).
The committed native locks cover Linux ARM64 and AMD64. Build-time downloads are
allowed; runtime needs only local mail, Rust and OpenSearch endpoints.

```sh
docker compose -f demo/docker-compose.yml up -d --wait --wait-timeout 180
docker compose config --quiet
# Fresh volume: provision OpenSearch before the application creates its indices.
docker compose up --build -d --wait --wait-timeout 180 opensearch
uv run --no-project --python 3.9 --with-requirements backend/search/requirements.lock \
  python backend/search/deploy.py
docker compose up --build -d --wait --wait-timeout 180 server web
curl http://127.0.0.1:8080/api/health
curl http://127.0.0.1:8080/api/v1/source/status
```

Open the demo at `http://127.0.0.1:8080`. If you change `WATCH_DESK_PORT`,
use that port in the browser. An explicit `PARSE_COMMAND_PUBLIC_URL` overrides
the default and must match the browser origin exactly.

The local web image reads the container's DNS servers at startup and renders
`/tmp/resolver.conf` on its writable tmpfs. Keep service discovery enabled on
the shared application network when running with Podman or Docker. To verify
the proxy, check `/api/health` through the web port. The nginx `/healthz`
endpoint checks only the web process.

Register/deploy the approved model through `backend/search/deploy.py` **before the
server first creates the passages index on a fresh volume**. The deployment tool
compares index generation metadata and refuses an existing incompatible index;
it does not silently take over an index the application already created. For an
existing volume, inspect the actual mapping/model generation and plan a reviewed
migration instead of deleting it. Rust installs its indices/templates and continuously
publishes canonical data without requiring the model. Enrichment and neural/hybrid
search become available when the local model is ready. There are no runtime
model/dependency downloads. Provisioning needs prepared local Python dependencies
or a connected preparation environment; the `uv` command is not an airgap download plan.

### Fictional Watch Desk demo opt-in

The multi-ship demo requires `compose.watchdesk-demo.yml`, which sets server-only
`PARSE_COMMAND_WATCHDESK_DEMO=true`. The base stack intentionally leaves the fictional
roster and exact-hash fixture assignment off. After the fresh-volume provisioning
step above, start the demo application with:

```sh
docker compose -f docker-compose.yml -f compose.watchdesk-demo.yml config --quiet
docker compose -f docker-compose.yml -f compose.watchdesk-demo.yml \
  up --build -d --wait --wait-timeout 180 server web
```

Only constructed bodies in `backend/config/watchdesk-fixtures/` are demo inputs.
Verify the isolated mailbox/destination before any explicit submission; startup
never sends them. Use 5 Nov 2026 in Calendar. Opt-in does not reparse/backfill stored
messages, erase volumes or establish production command/acknowledgement authority.

### x86_64 (amd64) local notes

The image sets `PYTORCH_FLAVOR=cpu-precxx11` for build and runtime.
Use `prepare_native.py` on an x86_64 host or specify `--arch amd64`.
The AMD64 hashes come from DJL's published artifacts. Offline verification
on AMD64 used OpenSearch 3.9.0 with a 1 GiB heap and detected a 384-value
vector from the deployed MiniLM model. This check covers inference, not
the full patched container build or production sizing.

- **512m heap:** adding `-XX:MaxNewSize=96m` to `OPENSEARCH_JAVA_OPTS` avoided parent
  circuit-breaker HTTP 429s during model chunk upload on the local x86_64 run. Retain
  the existing heap/offline/thread options when adding it. This workaround is
  **unverified on ARM64** and is not a production sizing recommendation; do not disable
  circuit breakers or reset data to hide resource failures.
- **Bootstrap order:** run `deploy.py` before the server first creates the passages
  index on a fresh volume. Otherwise deployment refuses the existing incompatible
  index metadata (`index_model_or_chunker_conflict_new_generation_required`). This
  is a generation guard, not permission to delete an existing index.

| Service | Persistent state | Local endpoint |
| --- | --- | --- |
| `web` | None; read-only static/proxy runtime | `127.0.0.1:8080` |
| `server` | Hidden OpenSearch custody/application indices | Internal `server:8081`; no host port |
| `opensearch` | `opensearch-data` | `127.0.0.1:9200` |
| Separate `demo/` | Original mail volumes | SMTP `:1025`, IMAP `:1143` |

The root server joins external `parse-command-demo_mail` to reach `mailserver:143`.
Start the demo first. Root `down` does not stop the demo. Compose 2.24.4+ is needed
for `!override`; `compose.intake.yml` is an empty compatibility overlay.
Do not use `down -v` to repair integration or migration problems.

The server cap is 256 MiB / one CPU; web is 32 MiB. These are enforced demo
limits, not measured operational throughput guarantees. OpenSearch keeps the
existing 512 MiB JVM and prepackaged native CPU dependencies. HTTP, cursor,
publication batch, tokenizer, custody and private-store bounds are enforced.
Application JSON logs rotate; raw mail/text/credentials are not logged.

## Continuous publication

IMAP custody retains each receipt before advancing its cursor. Canonical projections
and audit/publication outboxes use replayable steps and conditional writes; the
atomic boundary is one hidden OpenSearch document. Rust derives passage/provenance jobs from the preserved UTF-8 source and
observed narrative record spans. The approved tokenizer is checksum-verified;
chunks retain exact byte spans, stable IDs, 240-token windows, 24-token overlap
and the 256-model-token limit. Malformed source, invalid spans and conflicts fail
closed. The old Python snapshot publisher is a diagnostic tool, not a runtime
sidecar or required ingestion step.

Canonical records, lexical passages and immutable audits publish independently
of neural enrichment. Each bulk response item must succeed before its job is
acknowledged. Retries use capped backoff; source checksums prevent an older
publication response from acknowledging a newer subject projection. Audit
conflicts are compared rather than overwritten. Pending jobs survive restart;
index UUID changes replay retained jobs. Emptying an index in place without
changing UUID is not detected; restore/rebuild requires an explicit replay plan.

Indices are `parse-command-messages-v1`,
`parse-command-search-passages-minilm-v1`, and the retained
`parse-command-intake-test-audit-v1`. Existing test indices are preserved.
The API and stored templates are documented in [rust-application-api.md](rust-application-api.md).
No automatic retention deletion is enabled on these validation indices. The
agreed 365-day issue-time policy remains the deployment retention requirement;
physical hot/cold topology and policy rollout are separate work.

## Adopt existing custody and private state

Use the [verified snapshot migration procedure](settings-oidc.md#storage-and-migration).
Stop existing writers, take consistent snapshots, import and verify both hidden
state indices, then start the coordinated replacement with
`PARSE_COMMAND_REQUIRE_STATE_MIGRATION=true`. Preserve mailbox identity and parser
revision. Never start an independent intake worker against the same custody index.

```sh
docker compose exec -T server parse-command-intake status /etc/parse-command/config.json
```

Old SQLite volumes remain available for migration and rollback; the new runtime
neither mounts nor writes them. The importer preserves legacy records already
present in the Rust private store. It does not automatically assign their private
ownership to SSO accounts.

## Rollback

Retain the previous images and frozen SQLite snapshots. Stop new writers before
rollback and snapshot the new OpenSearch state. Reconcile messages, drafts,
preferences and other changes made since cutover before restarting an older
writer. Restoring a pre-cutover snapshot alone does not preserve newer state.
Never remove an old or new data volume to resolve a startup or migration error.

## Verification and boundaries

Use the Rust checks in `backend/README.md`. The Docker test command is now:

```sh
docker build --target test -f backend/Dockerfile -t parse-command-backend-tests:local .
docker build --target ui-test -t parse-command-ui-tests:local apps/watch-desk
```

Use the canonical Ark jobs when the compatible Ark CLI is installed. The export
contains protected builders/checkers but does not install that executable.
The Docker build-only UI stage includes its documented Node dependency and
locked checker tools; it does not modify Ark's pipeline or generated bindings.

The base stack uses the explicit local-demo auth/plaintext IMAP profile already
approved for v1. The optional OIDC overlay enables native Keycloak authentication;
its acceptance and cutover status is recorded in [verification](settings-oidc-verification.md).
On-premises Exchange PKI/TLS remains unimplemented. Runtime airgap assets are bundled, but an ordinary
Docker bridge is not an egress firewall; enforce enclave network isolation at
the deployment boundary. No service needs an external runtime endpoint.

### Local delivery check

With an isolated, automatically signed-in demo running and the local model
deployed, run `python3 demo/check_stack.py`. Use `--web-port` and `--smtp-port`
for nondefault loopback ports. This leaves one identifiable fictional reading
room notice in the demo mailbox and indices per run. It waits for the exact
body digest in keyword, semantic and hybrid search, checks the revision across
modes, then compares the reader's raw text byte for byte. The script uses
the standard library and the same SMTP helper as the demo. A restricted
station assignment or an inbox without active IMAP intake will prevent the
notice from appearing. Use a separate demo instance for this check.

The check retries a rate-limited search (HTTP 429) and a temporarily
unavailable semantic or hybrid search (HTTP 503) within the original
deadline. Retries go to standard error. The script sends the message
once. Run `python3 -Werror -m unittest discover -s demo` to exercise
recovery, timeout and immediate failure without a live mailbox.
