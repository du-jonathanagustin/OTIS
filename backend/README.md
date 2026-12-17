# Parse Command backend

The Rust parser, intake worker and application server live here. Shared contracts remain in [`../docs/ICD.md`](../docs/ICD.md); the React UI and retained Go reference source live in [`../apps/watch-desk/`](../apps/watch-desk/). See the [integration guide](../docs/integration/ark-export.md). SDK version 0.2.0 implements ICD 1.4.0 as local, compiled crates; nothing is published to a package registry.

The root [`compose.intake.yml`](../compose.intake.yml) overlay runs this worker
with Watch Desk, OpenSearch and the demo mail server in one Compose project.
See the [combined-stack guide](../docs/integration/combined-stack.md). The existing
standalone intake deployment in `compose.intake.yaml` remains supported.

The pinned Rust builder includes the C compiler needed to build AWS-LC for
TLS. Local development also needs a C toolchain and the OpenSSL CLI for the
loopback certificate tests. The runtime binaries link AWS-LC statically.

| Package | Responsibility |
| --- | --- |
| [`parse-command-application`](../docs/integration/ports-and-adapters.md) | Domain rules, use cases and the ports that they consume |
| `parse-command-server` | HTTP, Connect, authentication, search, inference and publication adapters |
| `parse-command-state` | Bounded access to hidden OpenSearch state, conditional document writes and pagination |
| `parse-command-types` | Strict core message, passage and audit DTOs, semantic validation, UTC timestamps and deterministic IDs |
| `parse-command-sets` | Shared message identifier interpretation |
| `parse-command-parser-api` | Borrowed scanner views, contributor trait, typed failures, cooperative work budget and bounded output sink |
| `parse-command-core` | Explicit registry/allowlist, profile selection, host metadata, core/audit separation and validated results |
| `parse-command-intake` | Demo mailbox monitor, custody journal, bounded MIME decoding and parser staging |
| `parse-command-optask` | Profile-specific OPTASK interpretation with rule provenance and external sample regression coverage |
| `parse-command-moverep` | Exact MOVEREP profiles, source-linked movement and cancellation candidates |
| `parse-command-casrep` | CASREP profile selection and interpretation |
| `examples/reference-parser` | Independent synthetic contributor crate exercised through the host; no production enablement |

This milestone provides a synchronous library host and OPTASK contribution. The [intake worker](INTAKE.md) adds read-only IMAP polling, MIME framing, hidden OpenSearch custody and durable outbox staging. The Rust application server supplies continuous OpenSearch delivery, passage construction, embeddings and HTTP. A successful parse returns an in-memory result, not a persistence acknowledgement. Unsupported or failed accepted email remains in the custody journal with an explicit state.

## Build and verify

Use the Rust version pinned in the [builder](Dockerfile) for workspace
checks. The parser SDK declares Rust 1.85 and the server declares 1.88.
Run these commands from the backend directory with Cargo on PATH.

Before moving a build offline, run `cargo fetch --locked` on a connected
builder with the same Cargo home. Preserve both the registry and Git caches.
The [OpenID Connect revision](https://github.com/ramosbugs/openidconnect-rs/commit/b2ed575efc89cce89a7e6dfc8a51362d9fa98fd4)
uses RSA 0.10.0 while retaining the package version 4.1.0. Verify the source
revision in `Cargo.lock` and the [release inventory](../scripts/ci/README.md#build-a-candidate)
when updating or mirroring the dependency.

```sh
cargo test --workspace --locked --offline
cargo clippy --workspace --all-targets --locked --offline -- -D warnings
cargo fmt --all --check
python3 tools/generate_types.py --check
```

Without a host Rust toolchain, run the workspace tests in the pinned build image
from the repository root:

```sh
docker build --target test -f backend/Dockerfile -t parse-command-backend-tests:local .
docker build --target lint -f backend/Dockerfile -t parse-command-backend-lint:local .
```

This target includes the demo configs needed by the synthetic custody tests.
External corpus regressions remain opt-in and are not copied into the image.
The server build uses the pinned Alpine/musl toolchain and verifies that both
executables have no shared-library dependencies before copying them into the
Distroless static runtime. The test stage adds OpenSSL only for certificate
fixtures; the lint stage installs the matching Clippy component.

Dependencies are pinned in `Cargo.lock`. Offline builds require the dependencies to have been provisioned beforehand; runtime airgap does not imply an unprepared machine can build offline. These libraries perform no network, filesystem, model or wall-clock calls during parsing. The external fixture test explicitly reads local files only when requested:

```sh
PARSE_COMMAND_SAMPLES=/absolute/path/to/OPTASK_Messages/parsed \
  cargo test -p parse-command-core --locked --offline external_fixture_conformance -- --ignored
```

The external test checks all message/passage/audit DTOs against the Rust contract and round-trips them without field loss. It also scans all fourteen preserved source bodies and verifies their exact message types and hashes. It does not verify OPTASK semantic interpretation. Keep supplied traffic, fixtures and USMTF knowledge outside this repository. Constructed generic contract cases live in the test sources.

To run the separate OPTASK semantic regression against the same external fixtures:

```sh
PARSE_COMMAND_SAMPLES=/absolute/path/to/OPTASK_Messages/parsed \
  cargo test -p parse-command-optask --locked --offline external_optask_regression -- --ignored
```

The [supported-message list](../README.md#supported-optask-messages) identifies the tested profiles. This test compares every approved example fact and header value, and allows additional explicit participants and uncertainty fields. It checks 13 periods, 27 frequencies, 25 activities and 8 contacts. Human approval of the sample wire structure does not by itself validate operational interpretation.

## Use the OPTASK contribution

Add `parse-command-optask` as a path dependency of the consuming backend crate. Construct `Box::new(parse_command_optask::OptaskParser)` in the host registry and explicitly enable the required exact identifiers from `SUPPORTED_MESSAGE_TYPES`; the library does not enable them globally. Pass decoded body and email subject separately to `ParserHost::parse`.

The profile selector distinguishes the short 2003 header from the observed standard/version-bearing headers. Known layouts have separate field rules. The 2003 subset requires an explicit host security context because that header supplies no policy; it does not manufacture a security policy or issue timestamp. The approved missing-year policy uses the immutable UTC intake-recorded year only when day, month and Zulu time are supplied, records the applied year in audit, and preserves explicit years. Missing month, day or zone remains unresolved. Named locations are valid source data without map geometry and do not alone trigger geospatial review.

Core status remains `partial` while records are retained without semantic projection. Bad record layouts produce audit diagnostics and a review flag while subsequent sound records remain available. All facts from a record are validated before emission; output-limit or cancellation errors still abort the entire result. Unknown classifications retain conflict status, and source caveats flag security review. Source POCs/participants do not assign local C2 roles or resolve command aliases.

The implementation validates exact integer-Hz conversion, date calendars, verified-time checksums and conditional period qualifiers. Daily crypto recurrences carry explicit UTC evidence and bounded expansion; unresolved dates remain unresolved. Full issue timestamps alone establish retention. Resource limits remain caller-supplied, and the crate adds no new third-party dependencies to the foundation's dependency set.

## Add a parser crate

1. Create a crate under `crates/` (automatically a workspace member). Depend on `parse-command-parser-api` and `parse-command-types` via workspace dependencies; inherit the workspace package settings and lints.
2. Start with [`examples/reference-parser/src/lib.rs`](examples/reference-parser/src/lib.rs). Implement `MessageParser::descriptor`, `assess` and `parse`. Declare exact message identifiers, profiles, ICD major version and emitted fact categories.
3. Use borrowed `MessageView` records, fields, rows and UTF-8 byte spans. `FieldView::raw()` preserves alignment; `normalized()` explicitly folds wrapped whitespace. Validate message-specific field layouts yourself. Unknown records remain available in the ordered view and host audit.
4. Assess profiles from body evidence. Return unsupported or ambiguous when appropriate. Email subjects are metadata and must not select a parser. Use static rule IDs for applicable evidence.
5. Emit a `HeaderInterpretation`, typed core facts and separate `AuditEntry` values through `ParseSink`. Every fact needs an audit entry whose `subject_id` matches its revision-scoped ID. Put spans, rule provenance and detailed evidence in audit payloads. Do not invent absent times or C2 routing.
6. Call `context.budget.checkpoint(units)` in loops. Return partial completeness and user-facing review flags for incomplete interpretations. No parser receives mail, storage or network clients.
7. Add your crate to the consuming host's dependencies, construct it in `Registry::new`, and explicitly enable its full message type in the registry's `BTreeSet`. Merely compiling the crate does not enable it. Identical claims fail registration; multiple applicable candidates fail selection regardless of registration order.
8. Exercise valid, missing, repeated, malformed, ambiguous and limit cases through `ParserHost`. Use the core integration tests as a host harness. Domain fixtures and their rule citations remain outside Git.

The embedding DTO supports separately constructed search passages; parsers do not run embeddings or emit replacement message storage envelopes. Schema changes start in `docs/schemas/types.schema.json`; regenerate with `python3 tools/generate_types.py`, then inspect and test the generated diff. Handwritten semantic validation remains in `parse-command-types/src/lib.rs`.

## Host guarantees and limits

The caller must provide all input/output/count/depth limits, enabled types, revision, recording timestamp, command IDs, cancellation and work budget. Test limits are test fixtures, not laptop capacity recommendations. No deployment resource defaults have been selected.

The host hashes the exact decoded UTF-8 body, derives expiry as 365 elapsed days from a resolved issue timestamp, and leaves unresolved expiry null. It strips one leading `SUBJ:` marker from decoded email metadata while retaining the original decoded value in audit. The intake MIME adapter preserves original receipt/header bytes and representation provenance in custody/audit. Only an explicit host policy override can validate security markings. Complete parser output remains `needs_review`; partial output remains `partial`.

The bounded sink checks fields, unique IDs, fact counts, serialized bytes and audit structure; a failed emission stays failed even if a contributor ignores the error. The host rechecks final envelope bytes and fact-to-audit links before returning either result stream. No partial result is returned after failure. Errors carry static codes and offsets, not message text; callers must also avoid logging source or output objects.

Compiled contributors are trusted code with process authority. Cooperative cancellation cannot preempt a loop that never checks its budget, and output limits cannot prevent allocations inside arbitrary contributor code. Dependency review, malformed-input tests and future process/container limits remain necessary. This interface does not establish durability, performance capacity or operational authorization.

## Application server

`parse-command-server` combines durable intake, continuous batched OpenSearch publication, typed read APIs, generated ConnectRPC services and owner-scoped private state in hidden OpenSearch indices. The parser SDK remains transport independent. See the [combined stack](../docs/integration/combined-stack.md) and [application API](../docs/integration/rust-application-api.md). Building the server requires Rust 1.100.1 in the pinned Docker build; the parser foundation retains its declared minimum. The root build context supplies the original application proto files and canonical index definitions.

Settings, native OIDC, hidden-state migration and verification are documented in [settings-oidc.md](../docs/integration/settings-oidc.md).

## CASREP contribution

The compiled `parse-command-casrep` crate adds exact CASREP dispatch independently
of OPTASK and GENADMIN. Demo intake enables it explicitly. See the
[CASREP integration guide](../docs/integration/casrep.md) for supported profiles,
ICD 1.3.0, immutable reports, derived history, search and acceptance tests.


## MOVEREP contribution

The compiled `parse-command-moverep` crate adds exact MOVEREP dispatch and
ICD 1.4.0 movement facts. It preserves MARACT action, TASKORG field-4 unit
names, optional SAIL milestones, REF and CANX evidence. The calendar presents
source candidates requiring review; configured ship-name matches affect
placement only. Full message access continues to use the existing station scope.
Coordinate-shaped MOVEREP fields produce validated source-linked map points;
route and area positions remain separate until their geometry is reviewed.

### Parser boundaries

The contributor crates own message-specific rules. The shared layers keep
source spans, field positions and typed failures intact.

| Repeated behavior | Owner and limits |
| --- | --- |
| Scanning, field budgets and free text (including RMKS) | `parse-command-parser-api::scanner` exposes the same views to every contributor. |
| Linear field normalization and row counts | `parse-command-parser-api::linear` offers required and defaulted lookups. Callers choose their diagnostic and offset. |
| UTC labels and coordinates | `linear::compact_utc` checks strict timestamps for contributors that require them. `coordinate` handles shared points. Partial dates, context-dependent resolution and the tolerant CASREP timestamp reader stay with their profiles. |
| MSGID layout and classification | `parse-command-sets::msgid` checks the supplied edition and decodes extended headers. Individual crates still select the accepted editions and decide how to report missing evidence. |
| Human-readable responses | The reader reuses acknowledgement response labels from the draft editor, retaining the source code. Unrecognized values and profiles keep their original text. |

Add shared rules only where field position, grammar and meaning agree.
Keep message-specific optionality, source attribution and review flags in the
corresponding contributor. Parser crates have no dependency on storage, HTTP
or the presentation layer.
