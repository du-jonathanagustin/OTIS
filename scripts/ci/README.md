# Verification and Helm candidates

Run from the repository root. [Verify OTIS](../../.github/workflows/verify.yml)
pins the Linux x86-64 toolchain and lists the Python and Buf dependencies.
For contracts, install `backend/search/requirements.lock` and `scripts/mutation/requirements.txt` into the same Python environment.
Use a fresh checkout for `scripts/ci/prepare-ui.sh`. It installs both
frozen Bun dependency sets and links the exported Ark tools.

```sh
tools=$(mktemp -d)
scripts/ci/install-tools.sh "$tools"
export PATH="$tools:$PATH"
scripts/ci/checks.sh rust
scripts/ci/prepare-ui.sh
scripts/ci/checks.sh ui
(cd apps/watch-desk && GOWORK=off go test -mod=readonly ./...)
scripts/ci/checks.sh contracts
scripts/ci/checks.sh deploy
```

The Rust job uses Podman and the OpenSearch image pinned in the search
Dockerfile. It runs the workspace checks, then the intake and server
integration tests against a disposable single node. The service binds to
loopback inside the shared test network namespace and publishes no host
ports. The `priority_scenario --anchor --publish-for-tests` example stages
the synthetic workflows and waits for the publisher to commit each expected
message revision. It uses a small test tokenizer without loading a model or
starting mail or HTTP services. The job stops the node on exit.

External corpus tests and
[mutation campaigns](../../docs/integration/mutation-testing.md) run separately.

## Build a candidate

Run the workflow manually on `main` with a version such as `0.3.0-rc.1`.
The candidate job runs after all checks pass. It builds twice, compares
the packaged charts, attests the checksum manifest and uploads an artifact.
It creates no tag and deploys nothing. For a local unsigned build with
Python 3.12 or later and Go 1.27.3, use a new output directory. Allow Go to
fetch dependencies or prepopulate the module cache for both Go modules.

```sh
tools=$(mktemp -d)
scripts/ci/install-tools.sh "$tools" release
export PATH="$tools:$PATH"
export GOWORK=off
out=$(mktemp -d)
python3 scripts/ci/release.py --version 0.3.0-rc.1 --output "$out/first"
python3 scripts/ci/release.py --version 0.3.0-rc.1 --output "$out/second"
cmp "$out/first/otis-0.3.0-rc.1.tgz" "$out/second/otis-0.3.0-rc.1.tgz"
(cd "$out/first" && sha256sum --check SHA256SUMS)
```

The input is the Git archive of HEAD. Uncommitted changes are excluded.
The build checks Syft's source inventory against the backend Cargo registry
and Git dependencies, each Bun lockfile and each Go module's archive checksums in
`go.sum`. It includes development dependencies. A checksum ending in
`/go.mod` covers only module metadata and does not require a package entry.
The pinned Bun binary reads lockfiles without installing packages. Local
workspaces are reviewed as source. A missing package or version prevents signing.
Only chart bytes are compared because CycloneDX includes scan metadata.

For a Git dependency, pin the full commit in the Cargo manifest. The release
check requires an HTTPS source with identical requested and resolved commits
in the lockfile. It checks that a single matching CycloneDX component at that
lockfile lists the exact source as its distribution reference. The package
name and version alone can match a different registry release. Prime both
the registry and Git caches with `cargo fetch --locked` before an offline
build. Review license notices from the pinned Git tree.

Extract the GitHub artifact into an empty directory. Using a trusted checkout,
set `ARTIFACT` to that directory, `COMMIT` to the approved 40-character SHA
and `VERSION` to the requested version. Verify the manifest signature
with a recent GitHub CLI and check every file against the approved build.

```sh
gh attestation verify "$ARTIFACT/SHA256SUMS" --repo du-jonathanagustin/OTIS \
  --signer-workflow du-jonathanagustin/OTIS/.github/workflows/verify.yml \
  --source-ref refs/heads/main --source-digest "$COMMIT" --deny-self-hosted-runners
python3 scripts/ci/verify_candidate.py "$ARTIFACT" --commit "$COMMIT" --version "$VERSION"
```

Review missing license declarations in `candidate.json` with the owners.
The source inventory includes development dependencies. Obtain separate
[image and package evidence](../../deploy/uds/README.md#release-inventory-and-handoff)
and supply the approved image digests in the [Helm values](../../deploy/helm/README.md).

## Monitor the server

The existing admin session protects `GET /api/metrics`. Test the endpoint
with an authenticated administrator and check that a viewer receives 403.
Use the [Helm monitoring overlay](../../deploy/helm/README.md#connect-monitoring)
for a dedicated scraper and optional OTLP trace export. Keep browser
cookies out of scrape configuration.

For a manual installation load [the rules](../../deploy/helm/otis/files/otis.rules.yml) into Prometheus
after configuring a target with job name `otis`. Add the target label
`inference="required"` only where model availability is required. Adjust
thresholds to the site's traffic and recovery objectives. Validate changes
with `scripts/ci/checks.sh deploy`.

Use the response's `x-request-id` to find the matching `span_id` in the
server's JSON request log. Valid W3C version 00 `traceparent` headers link
requests to an existing trace. Successful health, readiness and metrics
requests are counted without emitting request logs.
