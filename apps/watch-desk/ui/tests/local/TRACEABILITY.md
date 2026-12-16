# OTIS Playwright traceability

**No full-application case has run on the baseline or candidate.** The only passing browser evidence here is an archived run of 18 synthetic cases. No result establishes customer-site readiness. This inventory covers the documented browser outcomes below and the requested journey set, without claiming exhaustive product, parser, deployment or security coverage.

## Evidence at a glance

The review uses OTIS commit `50975c163f231209466a916d077cb7e63d02d535` and the uncommitted candidate on `codex/otis-playwright-50975c`, Dec. 16, 2026. Evidence links resolve locally against the sibling evidence directory outside Git. No browser or product was started for this matrix.

| Evidence class | Observed result | Limit |
| --- | --- | --- |
| [Station key fragment](#watch-review-and-station-scope) | 10 pure client helper checks passed. | No page, late arrival, token or server behavior executed. |
| [D15 validation](#d15-offline-validation) | 13 pure validator and formatter checks passed. | Synthetic inputs only. No modal or API execution. |
| [Draft privacy controls](#draft-privacy-controls) | 20 pure test-helper checks passed. | No real draft or account was read. |
| [Offline source-read contracts](#offline-source-read-contracts) | 47 pure checks passed. | Constructed payloads only. No decoder, server or browser execution. |
| [Offline fixture contracts](#offline-fixture-audit) | 29 static checks passed across 29 data files. | These are separate from synthetic browser cases and provide no application execution evidence. |
| Full application | Zero executed. No application videos. | The [reference harness](SETUP.md) seeds Go and SQLite. The current Rust API and OpenSearch require a verified disposable stack. A rebuilt reference binary alone cannot establish compatibility. |
| S01–S18 synthetic only | [18 passed](../../../../../../evidence/reconciliation/final18/synthetic/report.json) in 25.7 seconds with one worker, zero skipped, unexpected or flaky. | [Fixture substitutions](build.ts) replace services, grid and other dependencies. [Decoder cases](source-fixture.ts) use controlled responses. The [14-case snapshot and replays](../../../../../../evidence/reconciliation/README.md) overlap these cases and add no independent coverage. |
| D01–D31 discovery only | [31 candidate cases](../../../../../../evidence/reconciliation/logs/candidate/independent.log) across 15 files. The [baseline](../../../../../../evidence/reconciliation/logs/baseline/independent.log) listed 22 across the same number of files. | The nine additional listings establish discoverability only. A listed case can still have obsolete assumptions or a simulated backend. |
| B1–B6 blocked before discovery | Both [candidate](../../../../../../evidence/reconciliation/logs/candidate/full.log) and [baseline](../../../../../../evidence/reconciliation/logs/baseline/full.log) failed complete listing on six missing `@axe-core/playwright` imports. | Six files contain source declarations only. B1 also has an [external-fixture condition](../journey/present-extensible-structured-message-cards.spec.ts#L41). These are neither passes nor recorded skips. |
| M1 listed and prohibited | [One separate Meridian listing](../../../../../../evidence/meridian-ownership/discovery.log). | The [unconditional refusal](../meridian/conflict.meridian.ts#L28) prevents browser setup and requests. The [lifecycle model](../meridian/LAUNCHER-DESIGN.md) and negative controls provide zero app coverage. |
| Uncovered | A dash means no direct case in that column. | A related case can exercise only part of an outcome. The last column states the missing proof. |

The [candidate file hashes](../../../../../../evidence/reconciliation/candidate-tests.sha256) now differ for the [D14/D15 spec](../journey/prepare-structured-acknowledgements-and-track-status.spec.ts), [reconciliation notes](RECONCILIATION.md) and [navigation.ts](../journey/pages/navigation.ts#L10). The navigation type union adds Assigned work compared with the [archived helper](../../../../../../evidence/reconciliation/final18/source/ui/tests/journey/pages/navigation.ts#L10). The results belong to the archived inputs. The [input manifest](../../../../../../evidence/reconciliation/final18/input-manifest.sha256), [source hashes](../../../../../../evidence/reconciliation/final18/source/SHA256SUMS) and [recording hashes](../../../../../../evidence/reconciliation/final18/synthetic/SHA256SUMS) verified locally. Each S entry links the archived listing and the matching recording by report attachment path.

## Criterion matrix

Source links identify OTIS documents and lines at the base above. The [Nov. 4 working draft](../../../../../.pdlc-docs/command-tasking-visibility/command-schedule/solution-narrative.md#L22) distinguishes required and desired outcomes and leaves acceptance thresholds open. The [handoff standards](../../../.ark-handoff/context/standards.md) describe historical behavior. A divergence remains visible here even where newer documentation describes a different interface. Replay and Port identify requested checks in the legacy script and candidate, respectively. The IDs below are local references into the test index, not product requirement numbers.

### Draft required

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Raw USMTF input and command-specific tasking, events and correspondence | [Draft 24](../../../../../.pdlc-docs/command-tasking-visibility/command-schedule/solution-narrative.md#L24) | — | [D11](#d11) [D21](#d21) | [Fixture routing](#offline-fixture-audit) checked offline. Intake and extraction uncovered. Browsing supplied records or filtering ships cannot establish message attribution. |
| Frequency plans, crypto changeovers and flight quarters times | [Draft 26](../../../../../.pdlc-docs/command-tasking-visibility/command-schedule/solution-narrative.md#L26) | — | [B1](#b1) | No parser-to-schedule case. Reference cards cannot prove extraction. |
| Synchronized 24-hour schedule | [Draft 27](../../../../../.pdlc-docs/command-tasking-visibility/command-schedule/solution-narrative.md#L27) | — | [D16](#d16) [D18](#d18) [D19](#d19) | [Seed interval checks](#offline-fixture-audit) passed offline. Grid assertions remain unexecuted. No complete mock-message conversion or agreed window definition. |
| Correct coordinating command POC | [Draft 28](../../../../../.pdlc-docs/command-tasking-visibility/command-schedule/solution-narrative.md#L28) | — | — | [External and local identities](#offline-fixture-audit) checked in fixtures only. Product routing uncovered. A source contact does not establish command responsibility. |

### Draft desired

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Formatted response for POC review | [Draft 30](../../../../../.pdlc-docs/command-tasking-visibility/command-schedule/solution-narrative.md#L30) | — | [D14](#d14) [D15](#d15) [D20](#d20) | No end-to-end format or POC review proof. Draft status only. |
| Conflicts against the command schedule | [Draft 33](../../../../../.pdlc-docs/command-tasking-visibility/command-schedule/solution-narrative.md#L33) | — | [M1](#m1) | One fictional move with [static overlap arithmetic](#offline-fixture-audit) only. No general conflict detection proof. |

### Capability

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Inbox delivery, original retention, deduplication and interrupted retry | [README 25](../../../../../README.md#L25) | — | — | Uncovered. Browser HTTP retry tests exercise a different boundary. |
| Supported OPTASK activities, locations, reporting and source contacts | [README 27](../../../../../README.md#L27) | — | [B1](#b1) [D11](#d11) | Reading supplied values cannot prove profile selection or parse correctness. |
| CASREP INITIAL, UPDATE, CORRECT and CANCEL, equipment, repair, assistance, parts and linked history | [CASREP 59](../../../../../docs/integration/casrep.md#L59) | — | — | Uncovered. Generic lifecycle checks do not exercise CASREP linkage or bounds. |
| Keyword plus semantic message search and command, type, originator and issue-date filters | [README 32](../../../../../README.md#L32) | [S17](#s17) | [D11](#d11) | Synthetic search/detail pairing only. Ranking, fallback and combined filters remain open. |
| Optional revision-specific summaries | [README 34](../../../../../README.md#L34) | — | — | No current model-backed or unavailable-state journey. Historical disabled control differs. |
| Local React, Rust and OpenSearch with disconnected assets and optional OIDC | [README 47](../../../../../README.md#L47) | — | — | Blocked by the missing disposable product stack. No deployment or authentication evidence. |

### Calendar

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Separate Calendar and reader, landing layout, search above timeline | [Handoff 5](../../../.ark-handoff/context/standards.md#L5) | [S09](#s09) | [D03](#d03) [D02](#d02) | Navigation state only. Historical landing and Gantt layout remain unverified. |
| Search by title, body, ID, unit and location, updating timeline and upcoming list | [Handoff 7](../../../.ark-handoff/context/standards.md#L7) | [S06](#s06) | [D02](#d02) [D06](#d06) [D07](#d07) | Query persistence only. No matching or latest-query result proven. |
| Day and Month navigation, Today, date picker and UTC labeling | [Handoff 8](../../../.ark-handoff/context/standards.md#L8) | [S06](#s06) [S07](#s07) | [D04](#d04) [D16](#d16) [B2](#b2) | Control state only. Period changes require the real grid. |
| Full day, 30/60-minute grid and smaller visible window | [Handoff 9](../../../.ark-handoff/context/standards.md#L9) | [S06](#s06) | [D01](#d01) [D02](#d02) [D16](#d16) | Legacy drift. The current link retains interval but drops hours. No window or picker proof. |
| Month lengths, multi-day events and heading-to-Day selection | [Handoff 10](../../../.ark-handoff/context/standards.md#L10) | — | [D04](#d04) [D18](#d18) [D19](#d19) | Unexecuted. Month geometry and date selection need layout. |
| Rows, proportional bars, overlap, midnight, boundary clipping, exact labels, today and revisions | [Handoff 11](../../../.ark-handoff/context/standards.md#L11) | — | [D04](#d04) [D10](#d10) [D16](#d16) [D18](#d18) [D19](#d19) [D29](#d29) [D30](#d30) [D31](#d31) | Unexecuted. Dense event labels, continuation and non-color cues still need inspection. |
| Next five matches in chronological order with time, location and source | [Handoff 14](../../../.ark-handoff/context/standards.md#L14) | — | [D06](#d06) [D08](#d08) | Legacy drift. No current upcoming-section proof. |
| Unresolved times off the timeline with visible review and source link | [Handoff 15](../../../.ark-handoff/context/standards.md#L15) | [S09](#s09) | [D09](#d09) | Review link plus [static untimed cases](#offline-fixture-audit) only. Grid exclusion and complete unresolved-fact handling remain open. |
| Source round trip restores date, view, interval, hours and search | [Handoff 16](../../../.ark-handoff/context/standards.md#L16) | [S06](#s06) [S09](#s09) | [D01](#d01) [D04](#d04) [D06](#d06) [D16](#d16) [D21](#d21) | Synthetic URL and control checks omit real navigation and persisted hours. |
| Weekly windows, cross-year segments and source return | [README 37](../../../../../README.md#L37) | — | [D10](#d10) [D29](#d29) [D30](#d30) [D31](#d31) | Unexecuted in UTC, New York and Kathmandu. |
| Zulu/local projections, timezone-aware UTC calculations and saved preference | [Settings 22](../../../../../docs/integration/settings-oidc.md#L22) | [S07](#s07) | [D22](#d22) [D23](#d23) [D24](#d24) [D25](#d25) [D26](#d26) | Label only. DST, storage denial, reload, ordered raw lines and cross-session persistence remain open. |
| Multiple ship calendars and retained selections | [Settings 227](../../../../../docs/integration/settings-oidc.md#L227) | [S12](#s12) [S13](#s13) [S14](#s14) | [D21](#d21) | Sidebar, filtered groups, invalid roster and export subset only. Full roster, stale links and persistence open. |
| Browser preferences by verified scope, URL precedence, ship Defaults, zoom, panel states and excluded private content | [Settings 229](../../../../../docs/integration/settings-oidc.md#L229) | [S06](#s06) | [D01](#d01) [D21](#d21) [D25](#d25) | URL persistence only. No inspection of IndexedDB contents, isolation or initial read order. |
| Shell orientation, navigation, account and sign-out | [Journey 8](../journey/app-shell.spec.ts#L8) | — | [D03](#d03) | Existing journey only. No live session or successful sign-out proof. |

### Reliability

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Loading, empty, failed timeline, repeated failure and recovery | [Handoff 27](../../../.ark-handoff/context/standards.md#L27) | [S15](#s15) | [D05](#d05) [D07](#d07) [D08](#d08) [D17](#d17) | [Offline timeline checks](#offline-source-read-contracts) distinguish limits from failures. No actual grid retry, empty heading or server recovery proof. |
| Empty, failed and recovered message list plus selected detail | [Handoff 27](../../../.ark-handoff/context/standards.md#L27) | [S16](#s16) [S17](#s17) [S18](#s18) | [D12](#d12) | [Offline page checks](#offline-source-read-contracts) flag the empty page count. Five rendered records after retry remain unverified. |
| Same-origin JSON POST reads and no browser credentials, vectors or direct search access | [Rust API 5](../../../../../docs/integration/rust-application-api.md#L5) | [S15](#s15) [S16](#s16) [S17](#s17) [S18](#s18) | [D05](#d05) [D08](#d08) [D12](#d12) [D17](#d17) | [Constructed responses](#offline-source-read-contracts) cover selected fields. No server limit, credential, cache or partial-search enforcement proof. |

### Reader

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Searchable desktop list and reader, narrow stacking and visible record metadata | [Handoff 17](../../../.ark-handoff/context/standards.md#L17) | [S08](#s08) | [D11](#d11) | Raw component only. Historical ID in list, statuses and responsive placement remain open. |
| Subject, sender, times, location, multiple events and revisions | [Handoff 19](../../../.ark-handoff/context/standards.md#L19) | [S08](#s08) | [D11](#d11) [B6](#b6) | Fixture raw text only. Metadata correctness and revision provenance open. |
| Raw and parsed views, line numbers and highlighted supporting evidence | [Handoff 20](../../../.ark-handoff/context/standards.md#L20) | [S08](#s08) | [D11](#d11) [D13](#d13) [B5](#b5) | Exact raw text and keyboard navigation do not prove highlights or line numbering. |
| Revision-bound structured source sets, original fields and missing-set behavior | [Rust API 170](../../../../../docs/integration/rust-application-api.md#L170) | — | [B1](#b1) | Blocked by Axe and external references. Historical cards differ from the current set projection. |
| Lifecycle, stable source links, recipients, prior values and parse completion | [Rust API 204](../../../../../docs/integration/rust-application-api.md#L204) | [S09](#s09) | [B6](#b6) | [Offline detail checks](#offline-source-read-contracts) cover revision identity. Processing history and upstream state remain unexecuted. |
| CASREP serial, reporting UIC, category and action filters plus scoped reader history | [CASREP 73](../../../../../docs/integration/casrep.md#L73) | — | — | No CASREP-specific search, date-only repair estimate or history case. |
| Historical planned disabled Summarize action | [Handoff 22](../../../.ark-handoff/context/standards.md#L22) | — | — | Historical drift. Current optional summaries require revision-specific behavior, not a universal disabled state. |

### Drafts

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Response selection, exclusive response code, source REF and configured authority | [Rust API 187](../../../../../docs/integration/rust-application-api.md#L187) | — | [D14](#d14) [D15](#d15) | [D15 checks opening only](RECONCILIATION.md#draft-contract-audit). [Pure controls](#d15-offline-validation) isolate required fields. Source and settings integration remain unverified. |
| Private save, reload, copy, unsent state and external acknowledgment history | [Rust API 196](../../../../../docs/integration/rust-application-api.md#L196) | — | [D14](#d14) [D20](#d20) [B1](#b1) [B6](#b6) | Historical editable sidebar differs from the current generated modal. Saving must not imply sending. |

### Privacy

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Session changes hide drafts and keep private values out of shared results and detail | [Settings 11](../../../../../docs/integration/settings-oidc.md#L11) | [S16](#s16) [S17](#s17) | [D27](#d27) [D14](#d14) [B1](#b1) [B6](#b6) | [Decoded marker controls](#draft-privacy-controls) complement the [shared draft-array checks](#offline-source-read-contracts). Cross-account and Admin isolation untested. |
| Off-origin requests and uncaught page errors fail the conflict replay | [Port 46](../meridian/conflict.meridian.ts#L46) | — | [M1](#m1) | Prohibited. Test guard and modeled export failures cannot demonstrate browser privacy. |

### Notifications

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Grouped traffic, unread versions, publication failure and recovery | [Rust API 239](../../../../../docs/integration/rust-application-api.md#L239) | — | [D28](#d28) | Stubbed notification transport even in this spec. Delivery, failure recovery and durable reads open. |

### Export

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Selected date and ships, inclusive UTC limit, type filters, preview and partial reads | [Export 3](../../../../../docs/integration/calendar-export.md#L3) | [S02](#s02) [S03](#s03) [S04](#s04) [S12](#s12) | [D01](#d01) | Synthetic selection, 42/43-day boundary and retry only. Actual page propagation and backend limits open. |
| Offline ICS, stable revision/event UID, safe source return, points, intervals and untimed exclusions | [Export 10](../../../../../docs/integration/calendar-export.md#L10) | [S01](#s01) [S02](#s02) [S03](#s03) | — | Fixture download only. Real source coverage, recurrence handling and calendar import open. |
| Optional disposable CalDAV sync | [Export 21](../../../../../docs/integration/calendar-export.md#L21) | [S05](#s05) | — | Fake inconsistent counts and retry only. Server idempotency and viewer import open. |

### Networks

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| LOW and ALL notices, versioned acknowledgment, new traffic and cleared history | [Notices 61](../../../../../docs/integration/xnet-notices.md#L61) | [S10](#s10) [S11](#s11) | — | Simulated LOW and HIGH behavior only. ALL, actual stale writes and copy lifecycle open. |
| Desk filters, station limits, withholding inaccessible aggregates and multi-command copies | [Notices 54](../../../../../docs/integration/xnet-notices.md#L54) | — | — | Uncovered. Suppressing the HIGH feed does not establish authorization. |

### Access

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Viewer and Admin roles, enable, disable, revoke and private ownership | [Settings 9](../../../../../docs/integration/settings-oidc.md#L9) | — | [D27](#d27) | No real role enforcement, session revocation or OIDC coverage. |

### Settings

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Admin modal focus and unsaved edits, shared settings revisions, suggestions, AI and user management | [Settings 17](../../../../../docs/integration/settings-oidc.md#L17) | — | — | Uncovered. No stale-save conflict or secret exclusion proof. |
| Station and department scope, account narrowing and scoped paging | [Settings 57](../../../../../docs/integration/settings-oidc.md#L57) | — | — | [Key differences](#cached-pages) verified offline. Cached-page handling, authorization and server token invalidation remain open. |
| Private interests, owner-only text, outage clearing and live Shift recommendations | [Settings 260](../../../../../docs/integration/settings-oidc.md#L260) | — | — | Uncovered. Scope filtering, deduplication and separation from frozen briefing open. |

### Watch

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Shared watch settings and frozen login availability through token refresh | [Settings 73](../../../../../docs/integration/settings-oidc.md#L73) | — | — | Uncovered. A live calendar query cannot establish a frozen briefing. |
| Session, turnover or custom UTC window, inactivity, 42-day warning, refresh and undated traffic | [Catch-up 3](../../../../../docs/integration/watch-catchup.md#L3) | — | — | Uncovered. Export date limits are unrelated. |
| Private individual and bounded bulk reviews, late arrivals, scope recheck, retention and demo reset | [Catch-up 17](../../../../../docs/integration/watch-catchup.md#L17) | — | — | [Late-arrival path](#late-arrivals) inspected only. Inbox reads and formal acknowledgments are distinct. |

### Meridian

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Demo-only routes, source access and administrator decisions | [Meridian 3](../../../../../docs/integration/meridian-planning.md#L3) | — | [M1](#m1) | Prohibited. Positive demo-session checks cannot establish viewer or OIDC denial. |
| Version lineage, fresh review, stale decisions, separate private drafts and unchanged evidence | [Meridian 11](../../../../../docs/integration/meridian-planning.md#L11) | — | [M1](#m1) | Conflict path checks a pinned amendment and fixed source. No stored-byte, stale-decision, cancellation or restart proof. |
| Inspect conflict, reject, reload, propose again, accept and retain both decisions | [Replay 53](../../../../../scripts/priority-3-browser.cjs#L53) | — | [M1](#m1) | Prohibited. No plan mutation, persisted history or source timing observed. |
| Week and Month placement, date and ship exclusion, restore Meridian and reach Assigned work on mobile | [Port 141](../meridian/conflict.meridian.ts#L141) | — | [M1](#m1) | Prohibited. Task queue navigation cannot prove task completion. |
| Cancel the source, verify the retained decision and repeat verification after restart | [Meridian 73](../../../../../docs/integration/meridian-planning.md#L73) | — | — | Outside the conflict-only port. The separate staged replay is not Playwright evidence. |
| Check Rust readiness, local demo sign-in and return to Calendar | [Port 65](../meridian/conflict.meridian.ts#L65) | — | [M1](#m1) | Prohibited. Even a successful readiness response would not prove fixture ownership. |
| Retain the amended source and exact P-01 conflict, with no early acceptance | [Port 83](../meridian/conflict.meridian.ts#L83) | — | [M1](#m1) | Prohibited. An on-disk fixture hash would not prove server-stored bytes. |
| Reject with reason and actor, persist the conflict and original interval across reload | [Port 107](../meridian/conflict.meridian.ts#L107) | — | [M1](#m1) | Prohibited. No recorded decision. |
| Accept a fresh proposal, retain both reasons, move only the local block | [Port 124](../meridian/conflict.meridian.ts#L124) | — | [M1](#m1) | Prohibited. No verified decision history or source invariance. |

### Accessibility

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Keyboard, focus, labels, non-color cues, ARIA, contrast and readable overflow | [Handoff 28](../../../.ark-handoff/context/standards.md#L28) | [S06](#s06) [S08](#s08) | [D10](#d10) [B2](#b2) [B3](#b3) [B4](#b4) [B5](#b5) | Limited keyboard checks only. Axe scans, themes, full-page hierarchy and layout open. |

### Handoff

| Documented outcome or requested check | Source | Synthetic only | Listed or blocked | Missing proof or drift |
| --- | --- | --- | --- | --- |
| Backend contract, fictional fixture labels and no search credentials in the browser | [Handoff 25](../../../.ark-handoff/context/standards.md#L25) | — | — | No comprehensive fixture provenance or browser credential exposure check. |
| Desktop and mobile verification, startup instructions and honest mocked boundaries | [Handoff 29](../../../.ark-handoff/context/standards.md#L29) | — | — | Application inspection blocked. Setup and reconciliation documents exist. No deployment is claimed. |
| Timezone-aware schedule calculations in UTC | [Handoff 24](../../../.ark-handoff/context/standards.md#L24) | [S01](#s01) [S03](#s03) | [D22](#d22) [D23](#d23) [D24](#d24) | Export boundaries only. Ordered raw values across zone changes and grid positioning require the app. |
| Stable links, revision history and prior schedule values | [Handoff 23](../../../.ark-handoff/context/standards.md#L23) | [S09](#s09) | [B6](#b6) [D11](#d11) | A fixture URL cannot establish historical provenance. |
| Editable unsent acknowledgment beside raw text | [Handoff 21](../../../.ark-handoff/context/standards.md#L21) | — | [D20](#d20) [D14](#d14) | Historical requirement differs from the current modal. No sidebar acceptance claimed. |

## Candidate engineering checks

These checks address the requested test design. They add no product passes.

| Requested work | Evidence | Remaining limit |
| --- | --- | --- |
| Shared page objects and resilient locators | [Calendar](../journey/pages/calendar.ts), [messages](../journey/pages/messages.ts), [navigation](../journey/pages/navigation.ts), [ships](../journey/pages/ships.ts), [account](../journey/pages/account.ts) and [planning](../meridian/planning.ts) centralize interactions. | Source review cannot establish that every locator resolves at runtime. |
| Preserve raw content and privacy outcomes | [Ordered raw lines and full text](../journey/toggle-zulu-and-local-time.spec.ts#L61) remain distinct. [Shared reads](../journey/source-reads.ts) pair results with detail for private-value checks. | S08 and S16–S17 exercise related pieces. No full zone-toggle or private-session run exists. |
| Reconcile old ReadSchedules interceptions | [Seven-spec mapping](RECONCILIATION.md#legacy-source-reads) accounts for 21 baseline references. D05, D08, D12 and D17 distinguish outages from recovery. | S15–S18 use the decoder with synthetic responses. Actual backend behavior remains unverified. |
| Keep recordings outside Git | [Synthetic config](playwright.config.ts) allocates temporary output. The [reference recording config](journeys.config.ts) uses a private results directory. | The 18 archived recordings belong to synthetic cases only. No application recording or customer qualification exists. |

## Offline fixture audit

**29 Node tests passed on Dec. 16, 2026.** These are static consistency checks on fictional inputs at OTIS 50975c1. The [test file](schedule-fixtures.test.mjs) reads JSON and text with Node built-ins. It does not invoke the parser, Rust routing or planning code, the browser, or either application harness. No fixture or existing assertion changed.

| Question | Bounded evidence | Missing proof |
| --- | --- | --- |
| Which commands apply? | [Catalog checks](schedule-fixtures.test.mjs#L169) match 16 LF and CRLF hashes for eight bodies against the [fictional assignments](../../../../../backend/config/watchdesk-demo.json#L10). Shared watch and recurring radio belong to Tern and Halyard. The unassigned body names Meridian and Halyard but has an empty command set. The checks reject a changed allowlist, an added assignment and a dropped shared command. | [Intake policy](../../../../../backend/INTAKE.md#L84) separates explicit routing from opt-in exact-body assignments. These data checks cannot show that the backend applies the policy or authorizes a user. Unit strings in legacy seeds do not resolve commands. |
| Does Meridian have the right source? | [Seven manifest bindings](schedule-fixtures.test.mjs#L214) tie exact bytes to the authored revision, logical event and fact selection. The [priority intake](../../../../../backend/config/priority-1/intake.json#L67) assigns demo-meridian separately. Unrelated and cancellation bodies have no selected activity. | The competing amendment shares lineage. No winner is inferred. These checks establish neither version precedence nor server-stored bytes. |
| Are timed events supported? | [Nine projections](schedule-fixtures.test.mjs#L33) contain 61 event rows, including repeated examples across files. 53 have ordered UTC endpoints and eight have review reasons without endpoints. [Daily and reader citations](schedule-fixtures.test.mjs#L100) match 17 interval rows to raw lines, covering ten distinct examples. The revised replenishment retains a prior start and no prior end. | Only five further rows have start-only checks in [transition and lifecycle examples](schedule-fixtures.test.mjs#L263). Their raw lines do not supply the seeded ends. The remaining 31 timed rows have no full source comparison. No length, timezone, recurrence or extraction rule is derived from those projections. |
| Can an incomplete schedule become confirmed? | [Fault cases](schedule-fixtures.test.mjs#L127) reject an orphan, wrong message, reversed or normalized invalid time, extra minute, wrong citation and substituted receipt time. [Inspection](schedule-fixtures.test.mjs#L283) retains an unresolved source. | These checks exercise validators on in-memory mutations only. [ICD timing rules](../../../../../docs/ICD.md#L100) distinguish a time of day from an instant. The undated 1200Z–1800Z watch and 1330Z crypto token do not by themselves establish dated occurrences. The [recurrence contract](../../../../../docs/integration/main3-sync.md#L29) still needs projection evidence. |
| Who coordinates the work? | [Contact check](schedule-fixtures.test.mjs#L233) distinguishes the external POC on the original from P-01 in the fictional training roster. The [demo rule](../../../../../backend/crates/parse-command-server/src/work.rs#L204) assigns OPS coordination to P-01, leaves engineering without an owner and gives follow-up no known due time. The [existing Rust test](../../../../../backend/crates/parse-command-server/tests/work.rs#L42) was inspected only. | No test executes that rule. The priority engineering file called unassigned has a command but no local person. The watch-desk file of the same name has no command. [ICD contact rules](../../../../../docs/ICD.md#L140) preclude inferring the receiving command’s CO, XO, OPS or CHENG from a source role. No general routing or correspondence answer is supplied. |
| Is the scenario conflict internally consistent? | [Interval arithmetic](schedule-fixtures.test.mjs#L244) on Nov. 10 UTC gives zero overlap for 09:00–09:45, 30 minutes for the amended 10:30–11:15 against 10:45–11:15 training, and zero for the unrelated 14:00–14:30 window. | The [documented move to 11:15](../../../../../docs/integration/meridian-planning.md#L60) remains unexecuted. The [unconditional refusal](../meridian/conflict.meridian.ts#L28) still applies. |

The [draft success criteria](../../../../../.pdlc-docs/command-tasking-visibility/command-schedule/solution-narrative.md#success-criteria) leave measurement thresholds open. Neither aliases, general C2 ownership, correspondence attribution, flight quarters coverage nor the precise 24-hour window can be settled from these fixtures. The [illustrative legacy examples](../../../.ark-handoff/context/standards.md#L26) are presentation data. Their raw lines are insufficient evidence for a parser acceptance test.

The first executable run passed 23 of 24. The new negative control used a daily inspection without a receipt time, so it assigned an absent value. The corrected case verifies a real synthetic receipt timestamp in the Bravo fixture before injecting it. Five further checks cover two transition seeds, the lifecycle briefing, unresolved inspection and the modified allowlist. Final results were 29 passed, zero failed, skipped, cancelled or pending.

The following command reproduces the bounded check from the candidate root with Node 24.22.3. Its permission flags limit filesystem reads and disable child processes.

```sh
cd apps/watch-desk/ui/tests/local
node --permission \
  --allow-fs-read="$PWD/schedule-fixtures.test.mjs" \
  --allow-fs-read="$(cd ../journey/fixtures && pwd)" \
  --allow-fs-read="$(cd ../../../../../backend/config && pwd)" \
  --test --test-isolation=none --test-concurrency=1 --test-reporter=spec schedule-fixtures.test.mjs
```

<details>
<summary>Exact input files and SHA-256 hashes for the 29 data files and test source</summary>

| Input relative to the repository root | SHA-256 |
| --- | --- |
| [apps/watch-desk/ui/tests/journey/fixtures/find-upcoming-events-and-review-gaps.json](../../../../../apps/watch-desk/ui/tests/journey/fixtures/find-upcoming-events-and-review-gaps.json) | `bd8b584b70c4247bc6f6b8fa3563a08a4569ec9c2110ffd1d2ae203b8e00ceeb` |
| [apps/watch-desk/ui/tests/journey/fixtures/fit-week-calendar-to-screen.json](../../../../../apps/watch-desk/ui/tests/journey/fixtures/fit-week-calendar-to-screen.json) | `97a4a8cd1c69346705f745ce66cce064f37ab4e948b5626dc0cea4956b64e9b1` |
| [apps/watch-desk/ui/tests/journey/fixtures/inspect-message-records.json](../../../../../apps/watch-desk/ui/tests/journey/fixtures/inspect-message-records.json) | `317fa870a3ba272a41f7872c37384b90eaa07f0fae3b886a03ba54d3f148ff11` |
| [apps/watch-desk/ui/tests/journey/fixtures/read-the-daily-ship-schedule.json](../../../../../apps/watch-desk/ui/tests/journey/fixtures/read-the-daily-ship-schedule.json) | `f90170b9a30fe4e53d6547fa9c7c88036694dbafffdce59fe8566f78646aba71` |
| [apps/watch-desk/ui/tests/journey/fixtures/save-unsent-acknowledgement-drafts.json](../../../../../apps/watch-desk/ui/tests/journey/fixtures/save-unsent-acknowledgement-drafts.json) | `6b5a3a16b598c38db1e514ea7fe2358a1b70c806fa2249dd98a57075606ebc4f` |
| [apps/watch-desk/ui/tests/journey/fixtures/select-multiple-ship-calendars.json](../../../../../apps/watch-desk/ui/tests/journey/fixtures/select-multiple-ship-calendars.json) | `9fec64091e4f5e39798c3e0c1c97a57cd1c7b286f98d7a8d6060d093ac12eefc` |
| [apps/watch-desk/ui/tests/journey/fixtures/toggle-zulu-and-local-time.json](../../../../../apps/watch-desk/ui/tests/journey/fixtures/toggle-zulu-and-local-time.json) | `144e3951b107c61017abafb8d48ff73614f42cca2802661755fc746e57ed57c7` |
| [apps/watch-desk/ui/tests/journey/fixtures/view-message-record-lifecycle.json](../../../../../apps/watch-desk/ui/tests/journey/fixtures/view-message-record-lifecycle.json) | `310622671b2ea6eb6ea04ce9f49d58a8accfdba224a044db7855ef89a3de3f63` |
| [apps/watch-desk/ui/tests/journey/fixtures/view-weekly-ship-schedule.json](../../../../../apps/watch-desk/ui/tests/journey/fixtures/view-weekly-ship-schedule.json) | `118f1c5d9d1ce9209b0b31333af9b75e2cbb747e33db393cf121e44f7bbdfd5b` |
| [backend/config/watchdesk-demo.json](../../../../../backend/config/watchdesk-demo.json) | `7b92d34778d36ce39f6edf48db22b30bad364a247207feffda0ca7ac5ef209af` |
| [backend/config/watchdesk-fixtures/baseline-crypto.txt](../../../../../backend/config/watchdesk-fixtures/baseline-crypto.txt) | `7c450897a89cf82248137f54fd4dd64f5fa2c34893ec9a3dfe463b9daf7871d6` |
| [backend/config/watchdesk-fixtures/corvina.txt](../../../../../backend/config/watchdesk-fixtures/corvina.txt) | `2965a5834b92554524e139cd0e8c855427111bd53c47a438ee2b9af96ae26ebb` |
| [backend/config/watchdesk-fixtures/halyard.txt](../../../../../backend/config/watchdesk-fixtures/halyard.txt) | `7749519b5d738756e67cca814fe1b93654182c3c423fc89de044efddb9f03b4d` |
| [backend/config/watchdesk-fixtures/meridian.txt](../../../../../backend/config/watchdesk-fixtures/meridian.txt) | `27782f2eaee897f9191be71278bae66d8ac83341d61face0e6572f7abb140088` |
| [backend/config/watchdesk-fixtures/recurring-radio.txt](../../../../../backend/config/watchdesk-fixtures/recurring-radio.txt) | `0380cbb3598315a22b94225565789211284f056d6ff3d6a0529ab4a56f3db993` |
| [backend/config/watchdesk-fixtures/shared.txt](../../../../../backend/config/watchdesk-fixtures/shared.txt) | `64c11c4bc8b562c767b9789b3e511a8572361d933ec5388f261cc98e9e737b8d` |
| [backend/config/watchdesk-fixtures/tern.txt](../../../../../backend/config/watchdesk-fixtures/tern.txt) | `91476a40402ff5908acae65c7f5a5c28b522a445160323977bb2a8dcd8782649` |
| [backend/config/watchdesk-fixtures/unassigned.txt](../../../../../backend/config/watchdesk-fixtures/unassigned.txt) | `b7a5321675b9108ed3286fc4330c1dc05f114627ce6647b473f4f8f6267ad8a8` |
| [backend/config/priority-1/intake.json](../../../../../backend/config/priority-1/intake.json) | `607b30548432c9dc12d715848b6c5aaa2410b0afb8175ab88a571a97ce017e3c` |
| [backend/config/priority-3/personnel.json](../../../../../backend/config/priority-3/personnel.json) | `c60a72006099fb9cecbfb615f3af587df1c59902ebc1f1d4bd39f6a183a17999` |
| [backend/config/priority-1/sources.json](../../../../../backend/config/priority-1/sources.json) | `9a1108c0adc5261fed313e0531ced30b1ff4075212bad6475b3326fb87e364d1` |
| [backend/config/priority-1/original.txt](../../../../../backend/config/priority-1/original.txt) | `be1a29426ef93494dd36cb7e02375af787906c4638d053dac73dabcfdcb15515` |
| [backend/config/priority-1/unassigned.txt](../../../../../backend/config/priority-1/unassigned.txt) | `7f2a116b76a98dbb96fab62a39a55465dc9a4e349a51c08a70db3f9f9df1cd1f` |
| [backend/config/priority-1/unknown-deadline.txt](../../../../../backend/config/priority-1/unknown-deadline.txt) | `64a9e1346b4563ac914dde34e217819e8239e42a9e51692bb02cd0439312b678` |
| [backend/config/priority-1/unrelated.txt](../../../../../backend/config/priority-1/unrelated.txt) | `86409b0bb9735f2a8b8d877196336221a2bb36f5aeba75ab32eea1f79c464073` |
| [backend/config/priority-2/sources.json](../../../../../backend/config/priority-2/sources.json) | `e3fc88e89421c96cfd8d680adc4b7e81570dd29989f717d6677c026afd9909e6` |
| [backend/config/priority-2/amendment.txt](../../../../../backend/config/priority-2/amendment.txt) | `fca90b907a8366b75d546065dbfd1badc6de5f16807a6dc261c91cf0ef2d9039` |
| [backend/config/priority-2/cancellation.txt](../../../../../backend/config/priority-2/cancellation.txt) | `6f539fcbc4257198a70608a6508e94e7871da286f78513ab8ffe887f3057fb53` |
| [backend/config/priority-2/conflicting-amendment.txt](../../../../../backend/config/priority-2/conflicting-amendment.txt) | `ef355813228d04b41259f08f7721b9b9794ba8222f6941d3a1f3a99779b5efa7` |
| [apps/watch-desk/ui/tests/local/schedule-fixtures.test.mjs](../../../../../apps/watch-desk/ui/tests/local/schedule-fixtures.test.mjs) | `e5a202d114c38626ef01f133f13c61b3bf59a5c8de3ba9cd6b56355eb658a0b3` |

</details>

## Offline source-read contracts

**47 of 47 Node checks passed** on Dec. 16, 2026 with Node 24.22.3. Zero failed, skipped, cancelled or pending. The initial 37 passed before ten additional controls were added. This is separate from the [29 fixture checks](#offline-fixture-audit), which passed again, and the archived S15–S18 browser results. No browser, product module, database or server participated in this audit.

The [seven migration reviews](RECONCILIATION.md#assertion-review-by-migration) map 21 old references to the [current Rust shapes](RECONCILIATION.md#wire-contract-at-otis-50975c1). The [test source](source-read-contract.test.mjs) is the sole input to the 47 cases, with SHA-256 `6b98d22cb7ac1fe935da569bd0b7bf2eb328f3e9f5f661212eafa40c4f805599`. All data is constructed in memory. The [four controls](source-read-contract.test.mjs#L18) use the SHA-256 of the UTF-8 string `Fictional watch\n` with one trailing LF, revisions r1 and r2, an empty browse query, search term watch and a Nov. 4–5, 2026 UTC midnight-to-midnight timeline. The tests compare selected response fields. They neither validate whole protobuf objects nor enforce a production schema.

| Related journeys | Offline evidence | What remains open |
| --- | --- | --- |
| D05, D07, D08, D17 | [Timeline controls](source-read-contract.test.mjs#L90) reject wrong windows, missing arrays, bad points and intervals, excess rows and mismatched fact parents. [Limited success and failure](source-read-contract.test.mjs#L188) distinguish windowLimited from an independently supplied timeout or failed shard. | Engine status is a test input outside the response. A browser cannot infer it from a successful payload. No real retry, planner overlay, point rendering or limit warning was exercised. |
| D12 | [Page controls](source-read-contract.test.mjs#L112) check bounded rows, exact page arithmetic, header keys, permitted header fields, count scope and absent raw content. | The existing empty stub is intentionally unchanged. No proof of ordering, stale-parent filtering, cursor validity, actual five-record recovery or UI rendering. |
| D14, B1, B6 | [Detail controls](source-read-contract.test.mjs#L70) compare request key, row, metadata, embedded identity and available raw bytes. [Additional cases](source-read-contract.test.mjs#L221) cover malformed JSON, missing fields and legitimate distinct revisions. | A synthetic private marker and draft check cannot prove owner isolation. No real account, saved draft, external references or history was read. The normalized controls do not validate legacy datasets. |

The following commands reproduce the static suite from the candidate root. The permission flag limits reads to the test file. The [earlier fixture command](#offline-fixture-audit) was rerun separately.

```sh
cd apps/watch-desk/ui/tests/local
node --check source-read-contract.test.mjs
node --permission --allow-fs-read="$PWD/source-read-contract.test.mjs" --test --test-isolation=none --test-concurrency=1 --test-reporter=spec source-read-contract.test.mjs
```

The following separate Node control reproduced the multiline comparison gap in D14. It passed both assertions and is excluded from the 47 checks.

```sh
node --permission --input-type=module -e 'import assert from "node:assert/strict"; const s="synthetic\nsecond line"; const body={note:s}; assert.equal(JSON.stringify(body).includes(s),false); assert.equal(JSON.parse(JSON.stringify(body)).note,s); console.log("Multiline serialization control passed")'
```

## Draft privacy controls

**20 of 20 offline checks passed** using Node 24.22.3 on Dec. 16, 2026. Zero failed, cancelled, skipped or pending. The [four-case audit](RECONCILIATION.md#draft-contract-audit) explains the current modal, legacy workflow and session gaps. D14, D15, D20 and D27 remain discovery-only cases from the prior snapshot. No new discovery or Playwright execution occurred.

| Evidence | What it establishes | Limit |
| --- | --- | --- |
| [Multiline reproduction](private-text.test.mjs#L25) | The old serialized substring search misses the exact D14 value with an LF and retained spaces. The [new check](../journey/private-text.ts) rejects it after JSON round-trip. | Synthetic fault injection demonstrates an assertion defect. It supplies no evidence of a product leak. |
| [Positive detection controls](private-text.test.mjs#L33) | All five markers are detected as substrings in both results and detail. Additional controls cover CRLF, quotes, tabs, backslashes, keys and a structured JSON string. | Only exact contiguous strings are compared. No normalization, reconstruction across fields or arbitrary encoding search occurs. |
| [Negative and invalid-input controls](private-text.test.mjs#L62) | Clean responses remain unchanged. A literal backslash-n and separate fragments do not equal an LF marker. Empty markers and malformed nonempty structured JSON fail closed. | The helper receives decoded JSON. No traffic, caches, rendering, accounts or server state were inspected. |
| Strict TypeScript 7.0.2 | The three journey files containing all four cases and the imported helper type-checked with cached Playwright declarations. | Compilation cannot establish runtime reachability, locator validity or session isolation. |

The [D14 call](../journey/prepare-structured-acknowledgements-and-track-status.spec.ts#L198) precedes its unchanged serialized assertion. Removing just that call and its import from the reviewed source in memory reproduces the previous SHA-256 `1ac5e22a92f3462aebd849f908c0b60f57168d1a2d49342149458ab822acd107`. The earlier [47 read checks](#offline-source-read-contracts) and [29 schedule checks](#offline-fixture-audit) passed separately using their recorded commands. The 30 existing schedule hashes still match. None of these runs exercised the application or created recordings.

### Draft audit inputs

Only the first two files are runtime inputs to the Node privacy suite. The other files below identify the reviewed journey sources and fixtures. Product references in the audit are at OTIS 50975c163f231209466a916d077cb7e63d02d535.

| Input | SHA-256 |
| --- | --- |
| [private-text.test.mjs](private-text.test.mjs) | `9e025fe3f57635e6cd5292c11e0eb1dbe3510054b4283d1369ed499838395c1c` |
| [private-text.ts](../journey/private-text.ts) | `78401ccb574922cb521b2a25da3b92d51f2554275f7ef3121d8496df0d7fb6a8` |
| [source-reads.ts](../journey/source-reads.ts) | `31364300762071df46c87eb797e22b52cd82a255be0f683e6d68902e4353848a` |
| [prepare-structured-acknowledgements-and-track-status.spec.ts](../journey/prepare-structured-acknowledgements-and-track-status.spec.ts) | `234b9433b78ad2ef63d2f9c92048f4d686b4a39ecdf51e2c5f96bb9481dcea99` |
| [save-unsent-acknowledgement-drafts.spec.ts](../journey/save-unsent-acknowledgement-drafts.spec.ts) | `a8cbc102c699f4e15d5034cbf8fa84db9c28fde51455542a64b410ec086396e7` |
| [val-security-security-testing-private-drafts-reuse-the-fe513fcc.spec.ts](../journey/val-security-security-testing-private-drafts-reuse-the-fe513fcc.spec.ts) | `9bf9c9291d068b159f4fedb3347f9ed815d7b922f3017b4f98fa68ed7290a3f5` |
| [prepare-structured-acknowledgements-and-track-status.json](../journey/fixtures/prepare-structured-acknowledgements-and-track-status.json) | `519e723c4f3ee8c95ee65f12defca1055fe8d235546e3dd5dcfd8ad68375191d` |
| [save-unsent-acknowledgement-drafts.json](../journey/fixtures/save-unsent-acknowledgement-drafts.json) | `6b5a3a16b598c38db1e514ea7fe2358a1b70c806fa2249dd98a57075606ebc4f` |
| [val-security-security-testing-private-drafts-reuse-the-fe513fcc.json](../journey/fixtures/val-security-security-testing-private-drafts-reuse-the-fe513fcc.json) | `3a397f28f4af010660fd294840499c33a93088083086f35eb62197d126b662e4` |

### Draft audit commands

Each block starts at the candidate root. Node reads only the test and helper. The type check uses a temporary configuration outside Git so no toolchain or project settings change.

```sh
cd apps/watch-desk/ui/tests/local
node --permission --allow-fs-read="$PWD/private-text.test.mjs" --allow-fs-read="$(cd ../journey && pwd)/private-text.ts" --test --test-isolation=none --test-concurrency=1 --test-reporter=spec private-text.test.mjs
```

```sh
tools="$HOME/Library/Caches/ark/pipeline-tools/c1991d65af74c11c16957f90c08b4de8db860856ee0a4142999a1531a9d9cda4/node_modules"
compiler="$tools/@typescript/typescript-darwin-arm64/lib/tsc"
audit=$(mktemp -d /private/tmp/otis-draft-types.XXXXXXXX)
cat > "$audit/tsconfig.json" <<EOF
{"compilerOptions":{"noEmit":true,"strict":true,"skipLibCheck":true,"module":"esnext","moduleResolution":"bundler","target":"es2022","typeRoots":["$tools/@types"],"types":["node"],"paths":{"@playwright/test":["$tools/@playwright/test/index.d.ts"]}},"include":["$PWD/apps/watch-desk/ui/tests/journey/prepare-*.spec.ts","$PWD/apps/watch-desk/ui/tests/journey/save-*.spec.ts","$PWD/apps/watch-desk/ui/tests/journey/val-security-*.spec.ts"]}
EOF
GOMAXPROCS=2 "$compiler" -p "$audit/tsconfig.json" --listFiles > "$audit/files.log"
grep -E 'error TS|/(prepare-.*spec|save-.*spec|val-security-.*spec|private-text)\.ts$' "$audit/files.log"
```

## D15 offline validation

**13 of 13 Node controls passed** on Dec. 16, 2026 with Node 24.22.3 and concurrency one. Zero failed, cancelled, skipped or pending. These tests import the same [pure validator and formatter](../../src/components/preparation-format.ts#L44) used by the [modal](../../src/components/message-acknowledgement.tsx#L25). They do not render it. The [original D15 journey](../journey/prepare-structured-acknowledgements-and-track-status.spec.ts#L213) remains unchanged and discovery-only.

| Synthetic input | Observed result |
| --- | --- |
| [Two complete controls](d15-preparation.test.mjs#L10) | ACTAGCY with ACK and ICVALID with VALID each passed. Each formatted preview exactly matched the expected MSGID, REF and one response line. |
| [Three selection controls](d15-preparation.test.mjs#L39) | An empty dropdown reported only family and response. With ACTAGCY present, either an empty code or the ICVALID code VALID reported only response. |
| [Five reference controls](d15-preparation.test.mjs#L42) | A missing reference letter, source type, source originator or issue DTG each produced only its own field error. Nov. 31 also failed only the DTG check. |
| [Three settings and confirmation controls](d15-preparation.test.mjs#L47) | Removing responding authority, outgoing command or confirmation independently produced only the corresponding error. Confirmation is a validator input. The modal supplies it directly. |

All eleven invalid cases first checked the valid control, then verified the exact error field set, nonempty messages and formatter refusal. The original [fixture](../journey/fixtures/prepare-structured-acknowledgements-and-track-status.json#L5) lacks verified issue information. Its disabled button cannot isolate response selection. These controls supply the reference minute directly. They do not prove source provenance, receipt-time exclusion, Settings integration, Rust acceptance, persistence, clipboard behavior, privacy or no-send behavior.

**Serial policy remains open.** The [draft contract](../../../../../docs/integration/rust-application-api.md#L187) names serial as a REF input. The [UI required fields](../../src/components/preparation-format.ts#L68) and [Rust validator](../../../../../backend/crates/parse-command-server/src/preparation.rs#L41) permit omission. Every control supplies 007 to avoid treating either policy as settled. Rust was inspected only.

| Runtime input at OTIS 50975c1 plus the local candidate | SHA-256 |
| --- | --- |
| [Synthetic controls](d15-preparation.test.mjs) | `47eae1f5e3b3dd904ea6a87e3e357131938e05e572a935a730aa7b279124eb50` |
| [Unmodified preparation module](../../src/components/preparation-format.ts) | `06eb6a69526de1211bb6f8233b4bd2f38abf4db3d8bcb76b326d2657e3d139a1` |

The following command reproduces the checks from the candidate root with file reads restricted to the two inputs.

```sh
cd apps/watch-desk/ui/tests/local
node --check d15-preparation.test.mjs
node --permission --allow-fs-read="$PWD/d15-preparation.test.mjs" --allow-fs-read="$(cd ../../src/components && pwd)/preparation-format.ts" --test --test-isolation=none --test-concurrency=1 --test-reporter=spec d15-preparation.test.mjs
```

## Watch review and station scope

**10 client key checks passed. Late-arrival exclusion, cached-page behavior and server token rejection remain unexecuted.** The audit covers OTIS 50975c163f231209466a916d077cb7e63d02d535 and this isolated candidate on Dec. 16, 2026. No Playwright journey exercises a later arrival during bulk review or a station change while paging. [D28](../journey/view-watch-desk-notifications.spec.ts#L27) stubs the notification inbox. Its watermark does not exercise watch review. [D27](../journey/val-security-security-testing-private-drafts-reuse-the-fe513fcc.spec.ts#L26) holds identity verification without changing station. The [synthetic build](build.ts#L27) replaces watch catch-up and [synthetic services](services.ts#L42) supply a constant scope key.

### Late arrivals

The [watch contract](../../../../../docs/integration/watch-catchup.md#L17) excludes arrivals after the displayed receipt watermark, the sequence cutoff of the listed snapshot. A message can have an issue time inside the displayed window but arrive after this cutoff. The [frozen login briefing](../../../../../docs/integration/rust-application-api.md#L305) has a separate boundary.

| Criterion | Static evidence | Gap |
| --- | --- | --- |
| Preserve the displayed window across pages and submit the same cutoff | [Changes paging](../../src/components/watch-changes.ts#L112) carries before and watermark forward. The [panel](../../src/components/watch-turnover-panel.tsx#L278) compares page watermarks. The [bulk control](../../src/components/watch-turnover-panel.tsx#L359) blocks incomplete review data, mixed watermarks, active fetches and more pages. It submits first-page since, until and watermark plus current model filters to [review-all](../../src/components/watch-changes.ts#L140). | The [component test](../../src/components/watch-catchup.test.tsx#L261) inspects the request with a mocked service. It was read only. Actual page mixing, refresh timing and filter races remain open. |
| Exclude an older-issued message received after listing | [Rust filtering](../../../../../backend/crates/parse-command-server/src/changes.rs#L550) discards later ledger sequences. [review_all_keys](../../../../../backend/crates/parse-command-server/src/changes.rs#L230) checks the cursor, uses inclusive since and exclusive until for dated messages, includes a bounded undated set and applies command filters. The [handler](../../../../../backend/crates/parse-command-server/src/changes.rs#L702) writes only the resulting keys for the caller. | [Existing pure Rust test](../../../../../backend/crates/parse-command-server/tests/changes.rs#L355) includes an in-window late arrival and future watermark. The [integration test](../../../../../backend/crates/parse-command-server/tests/watch.rs#L208) checks later review state. Neither ran. No substitute selector was written. |
| Recheck station visibility for each list and bulk review | Both [list](../../../../../backend/crates/parse-command-server/src/changes.rs#L626) and [bulk review](../../../../../backend/crates/parse-command-server/src/changes.rs#L716) call [visible](../../../../../backend/crates/parse-command-server/src/changes.rs#L608), which resolves current station scope. The [station filtering test](../../../../../backend/crates/parse-command-server/tests/watch_features.rs#L87) checks hidden counts and issue time. | The [request schema](../../../../../docs/schemas/briefing.schema.json#L248) requires bounds and watermark. [Rust defaults omitted filters](../../../../../backend/crates/parse-command-server/src/changes.rs#L664). No prior scope fingerprint travels in this request. Whether expanded access between list and submit may include previously unseen pre-cutoff rows needs clarification. No such inclusion was observed. |

The Rust 1.98.1 toolchain directory exists under the local mise installation, outside PATH. The default and mise Cargo homes had no registry or Git dependency caches, and no backend vendor directory or prepared target was found. The [server manifest](../../../../../backend/crates/parse-command-server/Cargo.toml) and lockfile require dependencies including [chrono 0.4.46](../../../../../backend/Cargo.lock#L359), [serde_json 1.0.157](../../../../../backend/Cargo.lock#L3023) and [a pinned openidconnect Git revision](../../../../../backend/Cargo.lock#L1871). No Cargo build, dependency resolution or network operation was attempted.

### Station expansion between listing and Mark all reviewed

**The submitted receipt watermark caps arrivals. It does not identify the original visible set.** At OTIS 50975c1 the [watch contract](../../../../../docs/integration/watch-catchup.md#L17) requires displayed bounds, filters, a receipt cutoff and a fresh scope check. The [station rules](../../../../../docs/integration/settings-oidc.md#L66) and [Rust API guide](../../../../../docs/integration/rust-application-api.md#L297) bind paging tokens to scope. Neither specifies whether bulk review after expansion includes newly authorized earlier receipts, intersects with the original display or requires refresh. This is an open policy question. No changed-scope submission was executed or defect established.

1. **List and display.** [Calendar](../../src/pages/calendar.tsx#L69) supplies [ship filters](../../src/pages/calendar.tsx#L102) independently of search text. [Catch-up](../../src/components/watch-catchup.ts#L42) sends those filters, an upper bound and optionally a start. [Rust list](../../../../../backend/crates/parse-command-server/src/changes.rs#L626) authenticates the caller, [fills omitted bounds](../../../../../backend/crates/parse-command-server/src/changes.rs#L514) and reads that owner's reviews. [Client paging](../../src/components/watch-changes.ts#L115) keys cached results by request, user and observed scope among other inputs. Subsequent reads carry before and watermark. [List output](../../../../../backend/crates/parse-command-server/src/changes.rs#L305) describes scope in prose. Neither the [list cursor](../../../../../backend/crates/parse-command-server/src/changes.rs#L41) nor the bulk request carries a station fingerprint.
2. **Submission.** The [panel](../../src/components/watch-turnover-panel.tsx#L277) checks review metadata and matching watermarks. The [button](../../src/components/watch-turnover-panel.tsx#L359) also waits for fetching and paging to finish and requires an unreviewed row and no pending mark. It sends first-page since, until and watermark with current model filters to [review-all](../../src/components/watch-changes.ts#L140). The [schema](../../../../../docs/schemas/briefing.schema.json#L245) and [Rust input](../../../../../backend/crates/parse-command-server/src/changes.rs#L664) require the three scalar values, allow omitted filters and accept no displayed keys or scope token. [Rust validates](../../../../../backend/crates/parse-command-server/src/changes.rs#L199) filter shape, positive duration up to 42 days and watermark from zero through current ledger high. The [handler](../../../../../backend/crates/parse-command-server/src/changes.rs#L700) does not compare these values with a saved display.
3. **Scope and receipt order.** Both [routes](../../../../../backend/crates/parse-command-server/src/http.rs#L87) call [visible](../../../../../backend/crates/parse-command-server/src/changes.rs#L608) for the authenticated owner. [Station resolution](../../../../../backend/crates/parse-command-server/src/station.rs#L24) checks read permission and assignment policy, resolves assigned and personal responsibilities and computes a fingerprint. [Visibility](../../../../../backend/crates/parse-command-application/src/accounts.rs#L299) intersects command and message-type limits and checks unassigned access. Assignment expansion alone need not widen effective visibility. The [committed ledger](../../../../../backend/crates/parse-command-server/src/briefing.rs#L34) supplies [receipt sequences](../../../../../backend/crates/parse-command-server/src/briefing.rs#L244). [Source selection](../../../../../backend/crates/parse-command-server/src/changes.rs#L550) computes the high across entries before scope filtering, defaults an absent list watermark to that high, drops later receipts, retains the earliest receipt per core ID and applies current visibility.
4. **Key selection and write.** [Listing](../../../../../backend/crates/parse-command-server/src/changes.rs#L268) pages dated candidates before ship filtering. [Bulk selection](../../../../../backend/crates/parse-command-server/src/changes.rs#L230) spans all pages without before, uses source issue time in [since, until), and separately takes the first 50 undated sources by ID before filtering. Expansion can therefore change the undated subset too. [Filters](../../../../../backend/crates/parse-command-server/src/changes.rs#L16) allow any overlapping command plus unassigned rows when requested. Empty IDs without the unassigned flag impose no restriction unless noCommands vetoes all. [The write](../../../../../backend/crates/parse-command-server/src/changes.rs#L465) preserves first review times for retained keys under the submitting owner. Empty selection skips the write.

**Boundary case from source only.** A distinct B-only message already recorded at or below the displayed cutoff, issued in the window and newly visible after expansion from A to A+B can qualify with unchanged unrestricted filters. An explicit A filter excludes that B-only message. A later receipt above the cutoff remains excluded even with an older issue time. This reasoning assumes the old submission reaches Rust. Cache refresh timing and actual persisted keys remain unverified. Existing Rust tests cover [later arrival](../../../../../backend/crates/parse-command-server/tests/watch.rs#L208) and [personal narrowing](../../../../../backend/crates/parse-command-server/tests/watch.rs#L246). Neither exercises expansion. The Rust dependency constraint above still applies.

**Offline evidence on Dec. 16, 2026.** Node v24.22.3 syntax check passed and 9/9 tests passed with zero failures or skips. The controls directly import the production effectiveShips and selectedShipFilters helpers to detect unintended changes to default precedence, explicit selections, unrestricted and empty filters, unassigned inclusion and malformed selections. They vary shared settings only. They do not test station authorization, transport, Rust key selection, persistence or a browser.

```sh
cd apps/watch-desk/ui/tests/local
node --check watch-review-filters.test.mjs
node --permission --allow-fs-read="$PWD/watch-review-filters.test.mjs" --allow-fs-read="$(cd ../../src/components && pwd)/ship-calendars.ts" --test --test-isolation=none --test-concurrency=1 --test-reporter=spec watch-review-filters.test.mjs
```

| Input | SHA-256 |
| --- | --- |
| [Controls and synthetic inputs](watch-review-filters.test.mjs) | `084a3e9c606cc7e3e573be7abb9677aabc6b979dd5aae8d2ea06635b48d0f531` |
| [Production helpers](../../src/components/ship-calendars.ts) | `6f6a8523ecf26c8d251c5ad8178c867a66b543d2222248428018198bed0065f6` |

### Cached pages

The [station contract](../../../../../docs/integration/rust-application-api.md#L297) binds read windows to current scope. The client key fragment, a returned array of scope-related values, is only one part of that protection.

| Layer | Evidence and result | Limit |
| --- | --- | --- |
| Pure client helper | [sourceScopeKey](../../src/components/source-data.ts#L128) returns personal message scope, station assignment and the assignment-required flag. [One equivalent-profile control](station-scope-key.test.mjs#L40) produced equal fragments. [Nine same-account changes](station-scope-key.test.mjs#L44) produced distinct fragments for station revision, commands, responsibilities, unassigned visibility, station removal, assignment requirement and personal command, responsibility or unassigned preferences. | Compares actual function outputs by deep equality only. The supplied objects contain the fields read by this helper. No login, permission decision, cache, token or page was simulated. |
| Client integration, inspected only | [Message criteria](../../src/pages/messages.tsx#L54) guard reuse of pageToken. [Source reads](../../src/components/source-data.ts#L237) and [watch pages](../../src/components/watch-changes.ts#L116) include account ID separately from the fragment. [Profile scope](../../src/components/AccountProfileProvider.tsx#L102) keys the workspace. The [profile test](../../src/components/session.test.tsx#L142) changes station on refresh. | The helper cannot detect a change before updated profile data arrives. Remount, old-row removal, pending-response races and cache eviction remain untested. A responsibility definition change with unchanged profile values is outside this helper’s inputs. |
| Server paging, inspected only | [Station resolution](../../../../../backend/crates/parse-command-server/src/station.rs#L68) fingerprints assignment, revision, owner, preferences, policy and resolved profiles. The [request receives the resulting scope fingerprint](../../../../../backend/crates/parse-command-server/src/api.rs#L183). The [read fingerprint](../../../../../backend/crates/parse-command-server/src/api.rs#L891) incorporates it for [browse](../../../../../backend/crates/parse-command-server/src/api.rs#L322) and [search](../../../../../backend/crates/parse-command-server/src/api.rs#L448). [Read-window lookup](../../../../../backend/crates/parse-command-server/src/private.rs#L244) rejects expiry or mismatch. | The [existing window test](../../../../../backend/crates/parse-command-server/tests/pagination.rs#L15) checks mismatched fingerprints. It was not executed. A live same-account station transition followed by stale-token rejection remains uncovered. Watch before/watermark paging is a separate protocol. |

### Same-account station changes before a review click

**No unconditional refresh before submission is evident.** OTIS 50975c1 has two independent ways to retire the displayed pages after observing a change. An admin assignment update also invalidates prior session credentials on the server. A visible old button, a dispatched request and an accepted write are separate outcomes. This Dec. 16, 2026 audit traces source only except for the pure checks below.

#### Which requests can still authenticate

- [Admin assignment changes](../../../../../backend/crates/parse-command-application/src/accounts.rs#L180) advance the station revision and account epoch, the counter checked against the session's stored version. [Persistence](../../../../../backend/crates/parse-command-server/src/accounts.rs#L275) writes both together. [Request authentication](../../../../../backend/crates/parse-command-server/src/api.rs#L49) checks the [demo cookie](../../../../../backend/crates/parse-command-server/src/private.rs#L73) or [OIDC session](../../../../../backend/crates/parse-command-server/src/auth.rs#L569). An old session checked against the updated epoch fails, including on [OIDC renewal](../../../../../backend/crates/parse-command-server/src/auth.rs#L608). A stale demo token rejected on that branch does not fall through to automatic login. The [existing demo test](../../../../../backend/crates/parse-command-server/tests/watch_features.rs#L203) asserts revocation, unexecuted here.
- The [automatic demo path](../../../../../backend/crates/parse-command-server/src/api.rs#L71) with no parsed session token and a configured role has no prior cookie epoch to compare. A replacement valid same-account session could also authenticate. [Personal settings changes](../../../../../backend/crates/parse-command-server/src/accounts.rs#L209) can widen a prior personal restriction within the assignment without incrementing the epoch in that handler. These paths differ from reusing an old session after an admin edit.
- [Bulk review](../../../../../backend/crates/parse-command-server/src/changes.rs#L700) authenticates, then separately [resolves visibility](../../../../../backend/crates/parse-command-server/src/changes.rs#L608), selects keys and [writes reviews](../../../../../backend/crates/parse-command-server/src/changes.rs#L490). An edit between identity validation and scope resolution could yield a different scope than the display. An edit after key selection does not itself recompute those keys. No atomic comparison to the earlier list or final epoch check appears in that sequence. No interleaving, accepted write or defect was demonstrated.

#### How changes reach the screen

1. **Outer authentication gate.** The [native session and renewal endpoints](../../../../../backend/crates/parse-command-server/src/web.rs#L61) return stable owner/role scope plus accessScope from the [station fingerprint](../../../../../backend/crates/parse-command-server/src/station.rs#L64), including revision, preferences and resolved responsibilities, or a restricted hash on permission denial. [Gate checks](../../src/components/AuthGate.tsx#L34) run on [mount, visible focus or visibility change](../../src/components/AuthGate.tsx#L112), with activity renewal within ten seconds of access expiry. A pending check suppresses another trigger before it can set checking. Activity renewal does not request concealment. A session GET returning 401 tries refresh. Final denial or error removes the workspace. [During checking](../../src/components/AuthGate.tsx#L174) the mounted tree is hidden. An accepted changed combined key remounts [App](../../src/main.tsx#L19), whose [query client cleanup](../../src/App.tsx#L56) cancels queries and clears the old client. This also handles a changed responsibility definition absent from the profile fragment if the gate observes a new fingerprint.
2. **Inner account profile.** [The profile endpoint](../../../../../backend/crates/parse-command-server/src/accounts.rs#L198) separately reads the user and settings. [The provider](../../src/components/AccountProfileProvider.tsx#L21) requests them without HTTP cache or query retries, invalidates on visible window focus and exposes refresh. [Editing one's own assignment](../../src/pages/users.tsx#L105) calls refresh after saving. Editing another user does not invoke refresh in that user's tab. [Saving personal settings](../../src/components/AccountProfileProvider.tsx#L51) cancels profile reads and merges saved settings. No explicit profile poll, remote push or joint completion barrier with the gate appears here. [Error or missing profile](../../src/components/AccountProfileProvider.tsx#L75) replaces children. Existing data can render while a profile refetch is pending because there is no fetching guard. The [workspace key](../../src/components/AccountProfileProvider.tsx#L102) includes user, role, station assignment, required flag and login start. A changed assignment remounts children inside the same query client. A personal-only change can instead change the watch query key.
3. **Page selection.** [Canonical Calendar](../../src/pages/calendar.tsx#L205) uses [watch queries](../../src/components/watch-changes.ts#L112) keyed by watch scope, since, request, user ID and [observed profile fragment](../../src/components/source-data.ts#L128). The outer accessScope acts through remount. A different query key selects a different cache entry without purging all prior entries. The query sets 15 seconds stale time, 60 seconds inactive retention, no retry and no focus refetch. Neither duration guarantees refresh before a click. [Clock ticks and focus](../../src/components/watch-boundary.ts#L90) can move unpinned bounds. [Pinned snapshots](../../src/components/watch-catchup.ts#L42) retain until for the same snapshot key. [Refresh messages](../../src/components/watch-catchup.ts#L106) advances the snapshot or refetches the list without checking the profile. Later pages submit before and watermark. Matching watermarks alone cannot establish identical scope across reads.
4. **Rendering.** [List reads](../../src/components/watch-changes.ts#L65) forward a cancellation signal and validate response fields. [Invalid bounds, list error or refetch](../../src/components/watch-catchup.ts#L61) yield no displayed pages. Without a first page the [action group](../../src/components/watch-turnover-panel.tsx#L350) disappears. With pages, [tracking and watermark checks](../../src/components/watch-turnover-panel.tsx#L272) feed the [native button](../../src/components/ui.tsx#L14). Its disabled conditions cover a pending mark, list fetching including pagination, no unreviewed items, incomplete tracking, mixed watermarks or remaining pages. They do not include profile fetching or a fresh comparison with Rust. List errors offer retry and [mutation errors](../../src/components/watch-turnover-panel.tsx#L393) show a separate alert.
5. **Click and transport.** A click before the replacement render could use the [rendered first page and filters](../../src/components/watch-turnover-panel.tsx#L371). The [mutation](../../src/components/watch-changes.ts#L136) performs no profile refresh and passes no abort signal to [contractRequest](../../src/components/contract-request.ts#L7). [accountRequest](../../src/components/session.tsx#L114) uses same-origin credentials. [Session access](../../src/components/session-access.ts#L38) lets a sufficiently current or non-expiring session proceed without waiting for an ongoing check. Near expiry a queued request [rejects on changed combined scope or denial](../../src/components/session-access.ts#L13). Once dispatched, query cancellation cannot be assumed to retract a POST. Success invalidates the watch scope prefix after the request. A failed mutation alone does not invalidate pages.

**Remaining decision and execution gap.** The [watch rules](../../../../../docs/integration/watch-catchup.md#L20) and [focus rules](../../../../../docs/integration/settings-oidc.md#L109) do not settle the pre-cutoff expansion case above for a still-authorized submission. The [gate remount](../../src/components/AuthGate.test.tsx#L109), [profile replacement](../../src/components/session.test.tsx#L129) and [bulk payload](../../src/components/watch-catchup.test.tsx#L257) tests address separate behaviors and were not run. No combined test here orders gate and profile responses both ways, changes access mid-page or between render and click, or verifies the dispatched body, authentication outcome and stored keys after a delayed mutation. Those observations are necessary to distinguish stale display from a write.

#### Offline evidence for the profile inputs

**27/27 passed on Node v24.22.3**, with three syntax checks, zero failures and zero skips. The eight new checks use SHA-256-pinned production declarations for [assignment shape](../../src/components/session.tsx#L213) and [scope fragment](../../src/components/source-data.ts#L128). Both valid revisions pass independently in either order. A and A+B produce distinct fragments and an equivalent copy preserves the result. Five malformed assignments fail. The guard checks shape only. The ten fragment and nine filter controls documented in this matrix were rerun. Node warned that TypeScript stripping is experimental. No complete session validator, React render, cache, network, Rust or Playwright execution was involved.

```sh
cd apps/watch-desk/ui/tests/local
set -e
src="$(cd ../../src/components && pwd)"
for file in watch-station-profile.test.mjs station-scope-key.test.mjs watch-review-filters.test.mjs
do
  node --check "$file"
  node --permission --allow-fs-read="$PWD/$file" --allow-fs-read="$src/session.tsx" --allow-fs-read="$src/source-data.ts" --allow-fs-read="$src/ship-calendars.ts" --test --test-isolation=none --test-concurrency=1 --test-reporter=spec "$file"
done
shasum -a 256 watch-station-profile.test.mjs "$src/session.tsx" "$src/source-data.ts"
```

| Input | SHA-256 |
| --- | --- |
| [Profile controls and inline inputs](watch-station-profile.test.mjs) | `a05817877f62669c6505157221b66c9fcf8d749ad3073d7fb2d3812d5ed41e0d` |
| [Production assignment validator file](../../src/components/session.tsx) | `20df764cacb0afbe0004a6b398eb973a57042775a2570534ffc5ee3794c5aebb` |
| [Production fragment file](../../src/components/source-data.ts) | `65024ea8285fa50a71aef16c3339462a92db650d71a532ed564e5606bc2ada5c` |

### Scope control inputs and command

Node 24.22.3 ran ten checks with one worker, zero failures, skips, cancellations or pending cases. The [test](station-scope-key.test.mjs#L9) reads source text, verifies the exact function declaration hash before execution, strips TypeScript annotations with Node and loads that declaration alone in memory. The module’s React, session and transport imports never execute. Node reports an experimental warning for stripTypeScriptTypes. Any change to the pinned declaration stops the suite pending review.

| Input | SHA-256 |
| --- | --- |
| [Scope controls and inline profiles](station-scope-key.test.mjs) | `59cf7a0347bf35962f891225306f0c32560372b5a0590f6be0581ae652f8d7eb` |
| [Production source file](../../src/components/source-data.ts) | `65024ea8285fa50a71aef16c3339462a92db650d71a532ed564e5606bc2ada5c` |

The SHA-256 of lines 128–134 including the trailing LF is `dd78df3a2d7fdf5f4282c6e39080c43092129a5a59ff369f141e4013c3a2521f`. The following command reproduces the controls from the candidate root with file reads limited to the two inputs.

```sh
cd apps/watch-desk/ui/tests/local
node --check station-scope-key.test.mjs
node --permission --allow-fs-read="$PWD/station-scope-key.test.mjs" --allow-fs-read="$(cd ../../src/components && pwd)/source-data.ts" --test --test-isolation=none --test-concurrency=1 --test-reporter=spec station-scope-key.test.mjs
```

## Test index

Each heading points to the specific source declaration. The evidence link identifies the recorded observation. Repeated titles include their configured zone or request variant. The [reconciliation](RECONCILIATION.md) describes the legacy assertions and remaining drift. The [Meridian outcome map](../meridian/README.md#outcome-mapping) separates conflict, rejection, acceptance, view and navigation checks within M1.

### S01

[download preserves UTC bounds and stable source identity without search state](calendar-export.spec.ts#L4) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L1), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L118) and [video](../../../../../../evidence/reconciliation/final18/synthetic/calendar-export-download-p-605b4-entity-without-search-state/video.webm).

### S02

[ship and event filters constrain the file and reset on reopen](calendar-export.spec.ts#L26) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L2), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L158) and [video](../../../../../../evidence/reconciliation/final18/synthetic/calendar-export-ship-and-e-a71c2-he-file-and-reset-on-reopen/video.webm).

### S03

[invalid range blocks download and inclusive UTC boundaries recover](calendar-export.spec.ts#L45) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L3), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L198) and [video](../../../../../../evidence/reconciliation/final18/synthetic/calendar-export-invalid-ra-c928d-sive-UTC-boundaries-recover/video.webm).

### S04

[a failed read blocks export until retry and partial results stay labeled](calendar-export.spec.ts#L62) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L4), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L238) and [video](../../../../../../evidence/reconciliation/final18/synthetic/calendar-export-a-failed-r-5cfde-artial-results-stay-labeled/video.webm).

### S05

[demo sync rejects inconsistent counts and retries with the same events](calendar-export.spec.ts#L73) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L5), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L278) and [video](../../../../../../evidence/reconciliation/final18/synthetic/calendar-export-demo-sync--79750-etries-with-the-same-events/video.webm).

### S06

[keyboard export returns to Day and preserves date, search and interval through reload](current-ui.spec.ts#L13) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L6), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L326) and [video](../../../../../../evidence/reconciliation/final18/synthetic/current-ui-keyboard-export-9e37d-and-interval-through-reload/video.webm).

### S07

[a non-UTC account labels its date with the configured zone](current-ui.spec.ts#L25) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L7), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L366) and [video](../../../../../../evidence/reconciliation/final18/synthetic/current-ui-a-non-UTC-accou-557d2-te-with-the-configured-zone/video.webm).

### S08

[keyboard reader navigation exposes the complete raw source and resets on reload](current-ui.spec.ts#L34) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L8), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L406) and [video](../../../../../../evidence/reconciliation/final18/synthetic/current-ui-keyboard-reader-76757-source-and-resets-on-reload/video.webm).

### S09

[review link preserves the source and return query while navigation marks the active page](current-ui.spec.ts#L56) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L9), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L446) and [video](../../../../../../evidence/reconciliation/final18/synthetic/current-ui-review-link-pre-524d6-ation-marks-the-active-page/video.webm).

### S10

[later traffic requires versioned acknowledgement and failed writes stay actionable](notices.spec.ts#L21) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L10), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L494) and [video](../../../../../../evidence/reconciliation/final18/synthetic/notices-later-traffic-requ-2bc07-iled-writes-stay-actionable/video.webm).

### S11

[cleared notices appear only in history and HIGH omits the notice feed](notices.spec.ts#L57) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L11), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L534) and [video](../../../../../../evidence/reconciliation/final18/synthetic/notices-cleared-notices-ap-e231e--HIGH-omits-the-notice-feed/video.webm).

### S12

[only the selected ship exports and closing the dialog leaves the sidebar unchanged](ships.spec.ts#L5) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L12), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L582) and [video](../../../../../../evidence/reconciliation/final18/synthetic/ships-only-the-selected-sh-da750-eaves-the-sidebar-unchanged/video.webm).

### S13

[filtered group changes preserve hidden selections and mixed state across collapse](ships.spec.ts#L36) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L13), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L622) and [video](../../../../../../evidence/reconciliation/final18/synthetic/ships-filtered-group-chang-ddd24-mixed-state-across-collapse/video.webm).

### S14

[duplicate ship identifiers block selection until a valid roster loads](ships.spec.ts#L60) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L14), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L662) and [video](../../../../../../evidence/reconciliation/final18/synthetic/ships-duplicate-ship-ident-edcca--until-a-valid-roster-loads/video.webm).

### S15

[timeline decodes repeated 503 errors before a successful empty response](source-reads.spec.ts#L46) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L15), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L710) and [video](../../../../../../evidence/reconciliation/final18/synthetic/source-reads-timeline-deco-aeecd-a-successful-empty-response/video.webm).

### S16

[reload pairs list with the selected source detail](source-reads.spec.ts#L60) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L16), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L750) and [video](../../../../../../evidence/reconciliation/final18/synthetic/source-reads-reload-pairs--51be2--the-selected-source-detail/video.webm).

### S17

[reload pairs search with the selected source detail](source-reads.spec.ts#L60) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L17), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L790) and [video](../../../../../../evidence/reconciliation/final18/synthetic/source-reads-reload-pairs--aa8f4--the-selected-source-detail/video.webm).

### S18

[empty list, failed retry and restored five-record response stay distinct](source-reads.spec.ts#L72) — [listing](../../../../../../evidence/reconciliation/final18/synthetic/tests.txt#L18), [result](../../../../../../evidence/reconciliation/final18/synthetic/report.json#L830) and [video](../../../../../../evidence/reconciliation/final18/synthetic/source-reads-empty-list-fa-c5cd8-cord-response-stay-distinct/video.webm).

### D01

[calendar keyboard traversal preserves an explicit interval and search](../journey/align-calendar-search-and-controls.spec.ts#L9) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L2).

### D02

[inline search wraps and retains schedule context](../journey/align-calendar-search-and-controls.spec.ts#L27) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L3).

### D03

[watchstander orients, inspects a record reference and returns](../journey/app-shell.spec.ts#L8) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L4).

### D04

[month projection and source round trip](../journey/explore-the-monthly-ship-schedule.spec.ts#L8) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L5).

### D05

[month calendar distinguishes an empty timeline from a failed read and recovers](../journey/explore-the-monthly-ship-schedule.spec.ts#L72) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L6).

### D06

[shared search, upcoming chronology and source round trip](../journey/find-upcoming-events-and-review-gaps.spec.ts#L8) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L7).

### D07

[pending snapshot uses latest query](../journey/find-upcoming-events-and-review-gaps.spec.ts#L71) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L8).

### D08

[a failed timeline retry never implies success and the next retry recovers](../journey/find-upcoming-events-and-review-gaps.spec.ts#L96) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L9).

### D09

[unresolved inspection stays off the timeline and links back to its source](../journey/find-upcoming-events-and-review-gaps.spec.ts#L119) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L10).

### D10

[Week fits the desktop and discloses short overlapping events](../journey/fit-week-calendar-to-screen.spec.ts#L6) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L11).

### D11

[search and inspect traceable messages across screens](../journey/inspect-message-records.spec.ts#L9) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L12).

### D12

[empty message list and outage both recover five records on retry](../journey/inspect-message-records.spec.ts#L59) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L13).

### D13

[raw source highlights the lines supporting time and location](../journey/inspect-message-records.spec.ts#L89) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L14).

### D14

[prepare private acknowledgements, copy manually and retain external tracking history](../journey/prepare-structured-acknowledgements-and-track-status.spec.ts#L8) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L15).

### D15

[opening acknowledgement leaves the message unsent and requires a response](../journey/prepare-structured-acknowledgements-and-track-status.spec.ts#L213) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L16).

### D16

[read the daily ship schedule and return from its source](../journey/read-the-daily-ship-schedule.spec.ts#L8) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L17).

### D17

[day calendar distinguishes an empty timeline from a failed read and recovers](../journey/read-the-daily-ship-schedule.spec.ts#L82) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L18).

### D18

[UTC › replace calendar with react-big-calendar](../journey/replace-calendar-with-react-big-calendar.spec.ts#L11) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L19).

### D19

[America/New_York › replace calendar with react-big-calendar](../journey/replace-calendar-with-react-big-calendar.spec.ts#L11) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L20).

### D20

[save private unsent drafts and recover edits across screens](../journey/save-unsent-acknowledgement-drafts.spec.ts#L6) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L21).

### D21

[ship overlays combine discovery and preserve explicit source-return state](../journey/select-multiple-ship-calendars.spec.ts#L9) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L22).

### D22

[UTC › display zone changes real projection and survives source inspection](../journey/toggle-zulu-and-local-time.spec.ts#L12) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L23).

### D23

[America/New_York › display zone changes real projection and survives source inspection](../journey/toggle-zulu-and-local-time.spec.ts#L12) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L24).

### D24

[Asia/Kathmandu › display zone changes real projection and survives source inspection](../journey/toggle-zulu-and-local-time.spec.ts#L12) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L25).

### D25

[denied preference storage remains usable in memory](../journey/toggle-zulu-and-local-time.spec.ts#L122) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L26).

### D26

[saved account zone controls the calendar date across reload and UTC restoration](../journey/toggle-zulu-and-local-time.spec.ts#L144) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L27).

### D27

[private drafts reset on session signals and remain hidden during verification](../journey/val-security-security-testing-private-drafts-reuse-the-fe513fcc.spec.ts#L6) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L28).

### D28

[compact notification inbox, grouped traffic and persistent read transport](../journey/view-watch-desk-notifications.spec.ts#L7) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L29).

### D29

[UTC › weekly windows, civil navigation and source return](../journey/view-weekly-ship-schedule.spec.ts#L10) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L30).

### D30

[America/New_York › weekly windows, civil navigation and source return](../journey/view-weekly-ship-schedule.spec.ts#L10) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L31).

### D31

[Asia/Kathmandu › weekly windows, civil navigation and source return](../journey/view-weekly-ship-schedule.spec.ts#L10) — [listed only](../../../../../../evidence/reconciliation/logs/candidate/independent.log#L32).

### B1

[inspect every attributed structured reference and preserve the legacy workflow](../journey/present-extensible-structured-message-cards.spec.ts#L38) — [Axe import failed](../../../../../../evidence/reconciliation/logs/candidate/full.log#L2).

### B2

[whole calendar has valid ARIA hierarchy and operable dates and sources](../journey/val-a11y-accessibility-auditor-calendar-aria-rows-lack-a88024f6.spec.ts#L7) — [Axe import failed](../../../../../../evidence/reconciliation/logs/candidate/full.log#L5).

### B3

[Day and Week retain valid full-page accessibility after view changes](../journey/val-a11y-accessibility-auditor-calendar-rowgroups-and-w-3658b70b.spec.ts#L7) — [Axe import failed](../../../../../../evidence/reconciliation/logs/candidate/full.log#L8).

### B4

[Day links and Week disclosures provide keyboard-operable source access](../journey/val-a11y-accessibility-auditor-day-and-week-calendar-ev-a5d3a692.spec.ts#L7) — [Axe import failed](../../../../../../evidence/reconciliation/logs/candidate/full.log#L11).

### B5

[message view labels retain contrast in either selection and theme](../journey/val-a11y-accessibility-auditor-inactive-message-view-ta-225bb3f1.spec.ts#L7) — [Axe import failed](../../../../../../evidence/reconciliation/logs/candidate/full.log#L14).

### B6

[inspect source-owned lifecycle without acknowledging a saved draft](../journey/view-message-record-lifecycle.spec.ts#L7) — [Axe import failed](../../../../../../evidence/reconciliation/logs/candidate/full.log#L17).

### M1

[Meridian conflict replay](../meridian/conflict.meridian.ts#L37) — [listed](../../../../../../evidence/meridian-ownership/discovery.log#L3) and [prohibited](../meridian/conflict.meridian.ts#L28).
