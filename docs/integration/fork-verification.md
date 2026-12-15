# OTIS fork verification

The local check on 2026-12-15 used upstream `02bd9ae` and the [application at `165bd2b`](https://github.com/du-jonathanagustin/OTIS/commit/165bd2b61e666f37c39d15ae4c89e46a0e358e87).
The [additional session assertions](https://github.com/du-jonathanagustin/OTIS/commit/1543458) were included in the final UI check.
These results cover the Rust service and React client with synthetic data.
They do not constitute production acceptance or close any upstream tickets.

## Domain refactor follow-up

The [follow-up application](https://github.com/du-jonathanagustin/OTIS/commit/a639680)
keeps the existing HTTP contracts and storage keys. The [context map](ports-and-adapters.md)
identifies the owners of account access, ranked search and outbox delivery.
The application crate's dependency check, workspace formatting and Clippy
with warnings denied passed. A [focused mutation run](mutation-testing.md)
detected all 47 selected changes to the three extracted modules.

The local test harness initially omitted the offline cache setting.
Pointing OpenSearch at the checksum-verified CPU libraries restored
inference. The task log also showed two deployment requests for one
embedding model. The publisher now waits for in-progress deployments
and checks actual inference before advertising readiness.

The follow-up workspace run passed 286 tests with isolated OpenSearch
3.9.0. Four external-corpus tests were filtered out and 18 generated
documentation examples were marked ignored. Rootless Podman ran the Rust
checks, the rebuilt server and the web proxy. These results supplement
the earlier measurements below.

After an explicit unload, the local node recorded one completed deployment
task. One search returned HTTP 503 while a newly queued embedding retried.
The outbox recovered. The [delivery check](https://github.com/du-jonathanagustin/OTIS/commit/97a94c3)
now retries temporary model failures within its original deadline. Three
Python tests cover recovery without resending mail, deadline expiry and
immediate failure on other errors.

All three synthetic deliveries, including the interrupted check, matched
their IMAP body digests and exact original text in keyword, semantic and
hybrid search. Chromium opened the final revision, verified the original,
reloaded the reader and opened the calendar. Browsing and all three search
modes preserved page order on forward, reverse and repeat forward reads.

## Behavior checked

| Upstream issue | Fork behavior and verification | Scope or follow-up |
| --- | --- | --- |
| [#54](https://github.com/fleethacker/OTIS/issues/54), [#39](https://github.com/fleethacker/OTIS/issues/39), [#38](https://github.com/fleethacker/OTIS/issues/38), [#37](https://github.com/fleethacker/OTIS/issues/37) | Overlay stacking, notification actions and compact calendar controls, including week selection and refresh. Covered by the UI suite. | Checked on the local build. |
| [#8](https://github.com/fleethacker/OTIS/issues/8) | Offline chart for resolved locations. Unplotted source details remain visible. | Only resolved coordinates are plotted. |
| [#7](https://github.com/fleethacker/OTIS/issues/7), [#13](https://github.com/fleethacker/OTIS/issues/13) | Browser retrieval, stored revision identity, CPU burst, unavailable model and retry. [Measurements and storage decision](../opensearch/summaries.md). | Approved inference service, model assets and quality evaluation. Summary state lives in a revision-linked OpenSearch record outside the compact message. |
| [#53](https://github.com/fleethacker/OTIS/issues/53) | The demo account saved topics, received scoped semantic recommendations and cleared its interests. | Validate relevance with intended users. |
| [#45](https://github.com/fleethacker/OTIS/issues/45) | Incomplete draft, private save, stale revision conflicts, reload, edit, 375-pixel review, exact text download and scanner round trip. | [Local GENADMIN profile](../schemas/README.md#administrative-drafts) needs approved reference examples. No semantic GENADMIN intake parser or email transmission. |
| [#55](https://github.com/fleethacker/OTIS/issues/55) | Shared field access, layout checks, UTC parsing, MSGID handling and selected acknowledgement labels. [Parser ownership](../../backend/README.md#parser-boundaries). | Additional coded values need authoritative mappings. |
| [#23](https://github.com/fleethacker/OTIS/issues/23) | Optional same-origin font path, missing-file response and readable fallback in three themes. | [Licensed ITC Machine asset](../../apps/watch-desk/docs/brand-kit.md#optional-licensed-hull-lettering), distribution terms and rendered-face verification. |

## Evidence and repeatability

- The UI suite passed 337 tests. The bundled lint and formatting pipeline,
  both TypeScript checks and the production build passed. The workspace
  Rust suite including isolated OpenSearch tests passed 267 tests with
  formatting checked and Clippy warnings treated as errors.
  Four optional source-corpus checks require external fixtures. Generated
  documentation examples marked ignored were excluded.
- [Mutation testing](mutation-testing.md) lists the exact snapshots, remaining
  survivors and coverage gaps. [Browser performance](lighthouse.md) covers
  transfer size, rendering and accessibility on the optimized build.
- Loopback TLS tests exercised trusted HTTPS and IMAP peers with TLS 1.3
  and X25519MLKEM768 and rejected invalid endpoint identity. Actual peers
  determine the negotiated group. The client retains TLS 1.2 compatibility.
- The authenticated inbox now uses the same read rules for items and counts.
  Tests cover concurrent retries, retained markers, updated notices and
  compatibility with existing records. UI tests cover cancellation of a
  stale session request and a normal refresh after a 401.
- The [schema checks](../schemas/README.md) covered 29 resources, 73 JSON HTTP
  operations, ten Connect methods, 77 example cases and 26 live reads with Meridian enabled.
  The generated files were checked for drift. The application types and
  behavioral interfaces have [different owners](ports-and-adapters.md).
- The [delivery check](combined-stack.md#local-delivery-check) exercised
  loopback SMTP, IMAP intake, publication, keyword, semantic and hybrid search,
  and original-body identity. Chromium selected the exact revision in the
  reader. After the final server restart a fresh delivery passed all
  three searches, original body verification and a Chromium reader reload.
  Seventy consecutive single-page requests used no additional result
  windows. Browsing 21 records forward and back retained the first page.
- Rootless Podman ran the Rust and web checks. OpenSearch 3.9.0, the local CPU
  model, synthetic mail and Radicale ran on loopback. The test Nginx process
  ran as UID 0 inside the rootless namespace with capabilities dropped and a
  read-only filesystem because this host could not map the packaged UID 65532.
  Production image settings were unchanged.
- The [calendar integration](calendar-export.md) used a synthetic browser
  timeline, a real file download and a disposable Radicale 3.5.4 collection.
  A second sync updated the event. The viewer rendered two weeks in Chromium,
  and its proxy denied PUT, DELETE, POST and PROPFIND.
  A separate fresh delivery appeared in [Since last watch](watch-catchup.md).
  Chromium marked the revision reviewed, reloaded, verified persistence and
  followed the lifecycle link to the matching original message. Base and overlay Compose configurations
  parsed successfully. The optional multi-container calendar overlay still
  needs a deployment run.
- The [two-desk test](xnet-notices.md) for [#32](https://github.com/fleethacker/OTIS/pull/32)
  delivered three synthetic messages through a loopback SMTP relay and two
  disposable IMAP servers. Search, source filtering, notification privacy,
  acknowledgement, clearance and history passed. Chromium also checked desk
  switching and the cleared notice details. Both Compose overlays parsed.
  The Docker Mailserver overlay still needs an end-to-end run.
- The Python suites passed 95 tests with warnings treated as errors.
  [Helm](../../deploy/helm/) passed strict lint and packaging. The chart
  rendered 22 resources validated against Kubernetes 1.33 and five validated
  against the Istio CRDs. UDS validation separately checked 18 rendered
  objects and three package definitions. This run did not use a live
  Kubernetes cluster, identity provider or Exchange tenant. The standalone Ark CLI
  was unavailable. The exported pipeline configuration was used directly
  for UI testing and bundling.

## Acceptance still required

Agree on a receiving owner, mission workflow, approved data and release
scope with the prototype team. Confirm redistribution rights for the whole
repository, runtime images, dependencies, fonts and model. Rebuild the
candidate for its target architecture from the agreed commits. Check
[each embedded image SBOM](../../deploy/uds/tools/verify_artifacts.py)
against the release lock. Retain the matching scans, risk decisions and
signatures. A source inventory alone cannot establish the contents of
the runnable package.

The receiving environment must exercise OIDC and access boundaries,
mail connectivity, offline model provisioning, updates, rollback, backup
and restore, monitoring and recovery under load. Record the results in UDS
Proving Ground against the exact candidate. Production authorization and
sustainment need separate ownership.

## Upstream proposals

- [#24](https://github.com/fleethacker/OTIS/pull/24) and
  [#32](https://github.com/fleethacker/OTIS/pull/32) are covered above.
- [#29](https://github.com/fleethacker/OTIS/pull/29) has a
  [local replay](meridian-planning.md) for the original, amendment, review
  and cancellation. Seven authored messages passed through the parser and
  publisher. The HTTP replay passed 30 checks through the conflict, 20 on
  cancellation and 14 after restarting the server. Chromium verified the
  conflict, rejection, acceptance, reload, three calendar views, filtering,
  narrow-screen navigation and the assigned queue. The Rust tests cover
  stale writes, permissions and conflicting version histories. No real
  roster, personnel decision or instruction authority was exercised.

The Windows appearance and source-set reader already exist on main.
Archive uploads and an event challenge catalog are historical material.
