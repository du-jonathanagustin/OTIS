# Mutation testing

## Local campaign on 15 December 2026

Each run used a separate snapshot. The table links the revision that matches
each set of instrumented source files. The Rust run preceded the TLS upgrade.
The UI run preceded the dependency updates and Ark formatting changes.
The ordinary regression suites were run again after those changes.

| Scope | Probes | Killed | Survived | Uncovered | Timed out | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Rust](https://github.com/du-jonathanagustin/OTIS/tree/2750aa5) | 1,724 | 810 | 101 | 812 | 1 | 0 |
| [React client](https://github.com/du-jonathanagustin/OTIS/tree/e0d6d5f) | 1,983 | 1,455 | 401 | 125 | 2 | 0 |
| [Python](https://github.com/du-jonathanagustin/OTIS/tree/b971e17) | 952 | 323 | 0 | 629 | 0 | 0 |
| Total | 4,659 | 2,588 | 502 | 1,566 | 3 | 0 |

A killed mutant caused a test failure. A survivor executed without a detected
failure. An uncovered probe was never observed in the baseline. Timeouts
are inconclusive. The tests detected 83.8% of the 3,090 mutations with a
definite outcome. That percentage excludes uncovered probes and timeouts.

The first pass led to additional tests for model integrity, migration
evidence, schedule conflicts and Unicode limits. Remaining survivors include
calendar timeline decisions, parser branches and recurrence handling.
The three timeouts involved a lineage traversal comparison and two calendar
storage error guards. Review survivors for equivalent behavior before
treating them as missing assertions. Timing and shared browser state can
affect UI outcomes. Reproduce individual failures in isolation before
changing production behavior.

## Follow-up on 15 December 2026

The second pass included a disposable OpenSearch node and 49 additional
Rust integration cases. It exercised 395 more Rust probes. The Python
tests added coverage for generation, schema examples, migration evidence
and offline recovery. The UI baseline contained 330 tests. Of 38 UI
probes rechecked individually, 14 were killed and 24 survived.

| Scope | Probes | Killed | Survived | Uncovered | Timed out | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Rust](https://github.com/du-jonathanagustin/OTIS/tree/2750aa5) | 1,724 | 1,145 | 159 | 417 | 3 | 0 |
| [React client](https://github.com/du-jonathanagustin/OTIS/tree/cc7a1a9) | 2,020 | 1,502 | 393 | 125 | 0 | 0 |
| [Python](https://github.com/du-jonathanagustin/OTIS/tree/a16498f) | 952 | 453 | 0 | 499 | 0 | 0 |
| Total | 4,696 | 3,100 | 552 | 1,041 | 3 | 0 |

The tests killed 84.9% of the 3,652 mutations with a definite outcome,
or 66.0% of all probes. Expanding coverage also revealed more survivors.
These counts describe the linked snapshots. The Rust probe set predates
the transport upgrade, cursor fix and notification refactor. The UI set
predates the production build and session cleanup changes.

- The three timeouts reproduced in isolation in older pagination loops
  in the journal and inbox. [The replacement](https://github.com/du-jonathanagustin/OTIS/commit/b7898f7)
  checks page size, cursor ordering, progress and bounds. The original
  timeouts remain in the table.
- Start UI review with the calendar page, day timeline and message map.
  For Rust, review the parser, inbox and authorization decisions and
  expand execution of publication and API branches. Uncovered Python
  decisions include fixture validation and replay, offline loading and
  migration. Use synthetic fixtures and disposable services for those
  tests. Some acceptance paths require the separately supplied corpus.
- In a separate focused run, tests caught all 62 search filter mutations,
  all 40 sign-in gate mutations and all three comparisons in the new
  inbox domain module. The gate checks included the watch-session tests.
  Those results overlap the broader campaign and are reported separately.

A release candidate still needs a fresh campaign against its own revision.
Review survivors against the behavior they can change. Record an equivalence
argument or a failing regression case for each decision before closing it.

## Domain rules at [8afdc6d](https://github.com/du-jonathanagustin/OTIS/tree/8afdc6d)

The 71 application unit tests passed on the instrumented baseline. Running
them again with one comparison or condition inverted at a time produced a
test failure for each of the 47 probes in the three new modules.

| Application module | Probes | Killed |
| --- | ---: | ---: |
| Accounts | 13 | 13 |
| Publication | 7 | 7 |
| Search | 27 | 27 |

This focused run excludes adapters and decisions outside the instrumenter's
operator set, including pattern matches. Keep it separate from the earlier
workspace totals. It provides no new result for the older survivors.

## Scope and isolation

[The scripts](../../scripts/mutation/) invert one comparison or decision
at a time in a temporary copy of tracked files. Tree-sitter selects Rust
and TypeScript expressions. Python uses its standard AST. The runner starts
with all mutations off, records covering suites, then runs covering tests
until one detects the change or all pass. It uses a process group and timeout
for every subprocess. Run only in disposable development environments.

- Rust covers selected functions under `backend/crates/*/src`. It skips
  macros, constant expressions, generated types and test code. The default campaign
  uses the normal test selection. The optional OpenSearch pass also runs
  the ignored integration cases against a disposable node. Supply external
  corpus fixtures separately.
- The UI uses the Bun test files under `ui/src`. A batch enables a single mutation
  per test case and records whether the case executed that expression.
  Import-time or uncertain results are rechecked in fresh per-file processes.
  The campaign excludes generated code, test helpers and the Ark framework.
- Python covers backend search and migration tools, contract tooling,
  demo helpers, UDS tooling, candidate verification and the Helm smoke test.
  Some scripts only run during packaging or a live deployment.
- These checks do not cover the retained Go reference, third-party code,
  chart templates or every possible mutation operator.

## Repeat on the current revision

Use a clean checkout, Python 3.12, Helm 3.19, Bun 1.4.5, Rust 1.100.1, a C
toolchain and the OpenSSL CLI. Prepare the normal client and Ark dependencies
as in the [UI build](../../apps/watch-desk/Dockerfile). Install chart
dependencies before the Helm tests. Use the same absolute path when building
and running Rust tests in a container so compile-time fixture paths resolve.

Run the following commands from the repository root. Keep the temporary
directory outside the repository and preserve it until the report is archived.
Use the same source and installed UI dependencies for both UI snapshots.

```sh
set -eu
work=$(mktemp -d)
ref=$(git rev-parse HEAD)
python3 -m venv "$work/env"
. "$work/env/bin/activate"
python -m pip install -r scripts/mutation/requirements.txt -r docs/tools/requirements-validation.txt PyYAML
python -m unittest discover -s scripts/mutation
helm dependency build deploy/helm/otis --skip-refresh

python scripts/mutation/prepare.py rust "$work/rust"
(cd "$work/rust/backend" && cargo test --workspace --locked --no-run --message-format=json > ../cargo.jsonl)
python scripts/mutation/run.py rust "$work/rust" --jobs 2

python scripts/mutation/prepare.py python "$work/python"
python scripts/mutation/run.py python "$work/python" --jobs 2

python scripts/mutation/prepare.py ui "$work/ui"
python scripts/mutation/prepare.py ui "$work/single"
python scripts/mutation/run_ui.py "$work/ui" --jobs 2
python scripts/mutation/run.py ui "$work/single" --recheck "$work/ui" --jobs 2

python scripts/mutation/report.py \
  --rust "$work/rust" --rust-ref "$ref" \
  --python "$work/python" --python-ref "$ref" \
  --ui "$work/ui" --ui-ref "$ref" --recheck "$work/single" \
  --output "$work/mutation-results.json"
```

When Cargo uses a separate target directory, pass its path to `run.py rust`
with `--target`. For a fully isolated UI run use `run.py ui` on a fresh
snapshot and omit `--recheck` from the report command. This takes longer.

The report records each source revision, probe ID, file, line, byte column,
operator, status and attempt count. Failing suites and batched test numbers
are included when available. The report rejects missing, duplicate and
mismatched probe results. Probe IDs are local to each source snapshot.

## Optional OpenSearch and retry runs

Use an **isolated, disposable** loopback node. Load the synthetic
[Meridian workflow](meridian-planning.md) through the application publisher
first. The current message, audit, custody and search indices and the stored
application templates must be present. The test processes can leave state
behind when a mutant exits early. Keep production and shared data out of this
environment. The example below uses a temporary node named `otis-ci`
listening on port 19211. Run the loader from the uninstrumented checkout.
It uses the test tokenizer and waits for publication without opening a
mailbox. Model inference requires the separate search deployment checks.

```sh
(cd backend && PARSE_COMMAND_AUTH_MODE=local_demo \
  PARSE_COMMAND_TEST_OPENSEARCH_URL=http://127.0.0.1:19211 \
  cargo run --offline --locked -p parse-command-server --example priority_scenario -- \
  config/priority-1/intake.json --anchor --publish-for-tests)
python scripts/mutation/run.py rust "$work/rust" --jobs 2 --opensearch-port 19211
python scripts/mutation/run.py rust "$work/rust" --jobs 2 --opensearch-port 19211 --isolate-failures
```

The first mutation run adds intake and server integration cases to the normal
Rust suites. The second runs individual test cases in separate processes
for timeouts and harness errors. Add `--rust-integration --rust-isolated`
to the report command to include both results. A retry changes the outcome
only if it shows an actual test failure. The report preserves the original
status in that case. The commands keep separate result files so the initial
evidence remains available.
