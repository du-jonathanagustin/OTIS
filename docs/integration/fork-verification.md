# OTIS fork verification

The local check on 2026-12-15 used upstream `02bd9ae` and the fork with the watch and two-desk changes.
These results cover the Rust service and React client with synthetic data.
They do not constitute production acceptance or close any upstream tickets.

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

- The UI suite passed 284 tests. Both TypeScript checks passed. The workspace
  Rust suite plus separately selected isolated OpenSearch tests passed 192 tests.
  Four optional source-corpus checks require external fixtures. Generated
  documentation examples marked ignored were excluded.
- The [schema checks](../schemas/README.md) covered 28 resources, 59 JSON HTTP
  operations, ten Connect methods, 71 example cases and 23 live reads.
  The generated files were checked for drift. The application types and
  behavioral interfaces have [different owners](ports-and-adapters.md).
- The [delivery check](combined-stack.md#local-delivery-check) exercised
  loopback SMTP, IMAP intake, publication, keyword, semantic and hybrid search,
  and original-body identity. Chromium selected the exact revision in the
  reader. Seventy consecutive single-page requests used no additional result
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
- The Python suites passed 56 tests. The UDS validation command checked 18
  rendered objects. No live Kubernetes, identity provider or Exchange tenant
  was exercised. The standalone Ark CLI was unavailable. The exported pipeline
  configuration was used directly for UI testing and bundling.

## Upstream proposals still separate

- [#29](https://github.com/fleethacker/OTIS/pull/29) proposes a separate
  revision workflow and personnel planning. It overlaps current lifecycle,
  station assignments, source caches and calendar rendering. The existing
  app does not provide the full review and rescheduling workflow.

A merge preview against the fork found overlapping changes across these proposals. The
Windows appearance and source-set reader already exist on main. Archive uploads
and an event challenge catalog are historical material.
