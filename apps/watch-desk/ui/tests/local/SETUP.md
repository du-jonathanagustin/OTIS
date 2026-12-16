# Private application journey plan

This plan was prepared without provisioning dependencies, starting an application or contacting any service. It targets the OTIS [reference harness](../../../ark/pipeline/journey-process.ts#L61) at 50975c1 (Dec. 16, 2026). The shortest path uses a matching prepared Mac binary, matching tool modules and cached browser assets. Building the repository is a separate option.

**The application contract remains unresolved.** The [retained Go app](../../../main.go#L19) embeds the UI, seeds SQLite and registers [Connect schedule reads](../../../internal/service/source_data_service.go). The [current product](../../../../../README.md#capabilities) uses a [Rust POST API](../../../../../backend/crates/parse-command-server/src/http.rs#L102). No equivalent Go registration was found for the messages and command-roster paths. Even a successful binary build may leave the reference journeys failing. A real current-product run needs a disposable Rust-backed harness with an isolated search index, corresponding synthetic records and keys, local session and settings support, readiness and teardown. No such adapter was verified here. A mocked endpoint cannot establish that integration.

## Inventory and sources

This is a local cache review for macOS arm64. The accompanying evidence file deps.log enumerates versions found and unseen in the Bun cache and cached Ark module tree. It includes transitive lock entries, some optional. Cache presence alone cannot establish a complete or compatible installation.

| Input | Local finding and intended source |
|---|---|
| Runtime | Node 24.22.3 and Go 1.27.5 are available. The [handoff](../../../docs/ark-handoff.md#local-development) names Node 24, Bun 1.4 and Go 1.27.3. The [module](../../../go.mod) declares Go 1.27. The official sources are [Node.js](https://nodejs.org/) and [Go](https://go.dev/dl/). Exact CI patch parity remains unverified. |
| Bun | The host has Bun 1.4.4 in mise. [CI](../../../../../.github/workflows/verify.yml#L40) names @oven/bun-linux-x64 1.4.5. Local oven/bun@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 is labeled 1.4.5, Linux arm64, upstream [Oven](https://github.com/oven-sh/bun). Only image metadata was inspected. It could supply Bun in a matching Linux environment. It cannot use native Mac modules or replace the host browser, Go, Ark, dependency trees or application. |
| Ark | No verified compatible CLI on PATH. A development executable identified earlier has unknown compatibility. The [Ark handoff](../../../docs/ark-handoff.md#L16) points to [Defense Unicorns Ark](https://github.com/defenseunicorns/ark). Its revision needs owner confirmation for the supported build. Local ark/go and ark/ui supply framework code, not a verified CLI. The exported app revision does not identify the CLI revision. |
| [Runner packages](../../../ark/pipeline/toolchain/package.json) | Missing @playwright/test 1.63.0, @axe-core/playwright and axe-core 4.13.0. Cached Playwright Test 1.64.0 and 1.64.1 supported partial discovery. The Playwright and core packages at 1.63.0 are cached separately. Other absent direct pins include @bufbuild/buf 1.74.0, @happy-dom/global-registrator 20.14.5, @testing-library/user-event 14.6.7, baseline-browser-mapping 2.11.25 and rumdl 0.2.79. These include checks outside the journey runner. The [tool lock](../../../ark/pipeline/toolchain/bun.lock) and [registry normalization](../../../scripts/portable-lock.ts) specify [npm](https://registry.npmjs.org/). |
| Browser | The cached [Playwright](https://github.com/microsoft/playwright) 1.63.0 browser manifest names Chromium headless shell 1243 and FFmpeg 1011. Both exist on the Mac. Their combination with the pinned Test package remains unverified. Synthetic execution used shell 1255 and FFmpeg 1013. |
| [Application lock](../../../bun.lock) | Missing direct runtime pins are @connectrpc/connect and @connectrpc/connect-web 2.2.0, d3-geo 3.1.2, moment-timezone 0.6.6, react-big-calendar 1.20.0 and topojson-client 3.1.0. Missing development pins include @bufbuild/buf 1.74.0, @types/d3-geo 3.1.1, @types/react-big-calendar 1.16.3 and @types/topojson-client 3.1.5. The source is [npm](https://registry.npmjs.org/) using the [workspace manifest](../../../package.json). Cached examples include React and React DOM 19.3.0, React Router DOM 7.18.7, protobuf 2.16.0 and connect-query 2.3.1. |
| [Go dependencies](../../../go.mod#L9) | github.com/go-chi/chi/v5 v5.5.0 was absent from the extracted module cache. Only v5.3.2 was found. The intended sources are [go-chi](https://github.com/go-chi/chi) via the [Go module proxy](https://proxy.golang.org/) and the [repository checksums](../../../go.sum). |
| Outputs and inputs | bin/app is absent and ui/build contains only .gitkeep. Neither is a package download. The optional structured reference JSON is missing from journey/fixtures. The [original export](../../../../../docs/integration/ark-export.md) is the documented source. The existing conditional skip remains until an authorized synthetic equivalent is available. |

## Proposed commands, unexecuted

1. A disposable copy keeps build outputs, new dependencies and videos outside every checkout. The commands use Bash on the Mac and include the candidate's untracked test files because a Git archive alone omits them.

```bash
set -euo pipefail
umask 077
C=/Users/jonathan.agustin/.codex/worktrees/otis-pw-50975c/OTIS
BASE=50975c163f231209466a916d077cb7e63d02d535
R=$(mktemp -d /private/tmp/otis-private.XXXXXX)
export TMPDIR="$R"
git -C "$C" archive "$BASE" apps/watch-desk | tar -x -C "$R"
cd "$R/apps/watch-desk"
cp -R "$C/apps/watch-desk/ui/tests/" ui/tests/
```

2. With trusted prebuilt inputs, the following shell variables identify the matching application executable and prepared toolchain node_modules directory. Copying the binary preserves the launcher's fixed bin/app path. This path skips installation and building entirely.

```bash
mkdir -p bin
cp "$PREPARED_OTIS_APP" bin/app
export OTIS_JOURNEY_MODULES="$PREPARED_OTIS_MODULES"
```

3. If prebuilt inputs are unavailable, the following **provisioning** block is a separate approval scope. These commands can download and install packages. They adapt [CI preparation](../../../../../scripts/ci/prepare-ui.sh) to the private copy to avoid modifying any Git checkout. The Go cache stays private. The existing matching browser cache avoids an extra browser download.

```bash
tools="$R/tools"
mkdir -p "$tools"
bun install --frozen-lockfile
cp ark/pipeline/toolchain/package.json "$tools/"
bun --no-install scripts/portable-lock.ts ark/pipeline/toolchain/bun.lock "$tools/bun.lock"
(cd "$tools" && bun install --frozen-lockfile)
ln -s "$tools/node_modules" ark/node_modules
bun --no-install scripts/bind-tools.ts "$tools"
export OTIS_JOURNEY_MODULES="$tools/node_modules"
export GOMODCACHE="$R/gomod" GOCACHE="$R/gobuild" GOWORK=off GOTOOLCHAIN=local
go mod download
```

4. **Building this checkout** is needed only after provisioning when no prepared binary exists. The documented path is NODE_ENV=production ark run job build with the approved CLI and its matching ARK_FRAMEWORK_ROOT. Ark may bootstrap additional tools. The following unverified alternative combines the [CI UI build](../../../../../scripts/ci/checks.sh#L43) and the [Go embed target](../../../main.go#L19) to avoid the CLI. A network-isolated build with complete caches prevents missing dependencies from being silently fetched.

```bash
export PATH="$PWD/ark/node_modules/.bin:$PATH"
export GOPROXY=off
NODE_ENV=production bun --no-env-file --no-install --config=ark/pipeline/bunfig.toml ark/pipeline/build-ui.ts
test -s ui/build/index.html
mkdir -p bin
go build -mod=readonly -p=1 -o bin/app .
```

5. **Discovery and execution** use the [private launcher](record-journeys.mjs) from this disposable apps/watch-desk. The first command lists cases so import failures remain separate from browser failures. The next two exercise focused and full journeys only in an approved loopback-only environment with synthetic seed data and no credentials. The same procedure in a second fresh directory without the candidate overlay preserves the baseline. The baseline uses the candidate launcher by absolute path because the launcher is new.

```bash
test -x bin/app
runner="$C/apps/watch-desk/ui/tests/local/record-journeys.mjs"
node "$runner" --list
node "$runner" align-calendar find-upcoming read-the-daily view-weekly toggle-zulu inspect-message-records
node "$runner"
```

Each invocation prints its private otis-journeys-* directory under TMPDIR. The [config](journeys.config.ts) records every executed case with one worker under results/&lt;case&gt;/video.webm and writes report.json there. Listing produces no videos. The [launcher](record-journeys.mjs#L26) checks that the output is outside Git, stages a binary copy and disables uploads. The [process helper](../../../ark/pipeline/journey-process.ts#L61) supplies mock identity, per-test seed, fresh SQLite and an assigned port. Loopback access alone does not enforce egress isolation. These commands do not target an existing deployment or qualify a customer site.
