# OTIS browser coverage inventory

The [current reconciliation](RECONCILIATION.md) records the 18-case synthetic run, 21-spec review and open requirements. The [setup plan](SETUP.md) identifies the outstanding application prerequisites.

The baseline has 21 journey files. This map records source inspection before edits at OTIS commit 50975c1 (Dec. 16, 2026). File names below refer to [journey specs](../journey/) without the .spec.ts suffix. Existing assertions are leads for verification, not passing results. The Go reference stack cannot establish Rust deployment behavior.

| Documented outcome | Baseline evidence | Remaining browser proof |
| --- | --- | --- |
| [Solution narrative, Required capability and Success Criteria](../../../../../.pdlc-docs/command-tasking-visibility/command-schedule/solution-narrative.md) and [Capabilities](../../../../../README.md#capabilities) | inspect-message-records and present-extensible-structured-message-cards inspect supplied records | Raw text through intake, duplicate/retry handling, command extraction, correspondence, frequency, changeover, flight times and correct coordinating contact through a full 24-hour schedule |
| [Calendar, Capabilities](../../../../../README.md#capabilities) | app-shell, read-the-daily-ship-schedule, view-weekly-ship-schedule, explore-the-monthly-ship-schedule, replace-calendar-with-react-big-calendar, fit-week-calendar-to-screen | Rust-backed rendering, overlap and time boundaries with complete source data |
| Calendar discovery and return | align-calendar-search-and-controls, find-upcoming-events-and-review-gaps, select-multiple-ship-calendars, toggle-zulu-and-local-time | Saved account zone, station scope and cross-session restoration |
| [Calendar export, file and optional demo](../../../../../docs/integration/calendar-export.md) | [Component checks](../../src/components/calendar-outlook.test.tsx), no journey | Browser download, filters, bounded dates, source privacy, partial reads, repeat sync and actual import |
| [Search and evidence](../../../../../README.md#capabilities) | inspect-message-records, view-message-record-lifecycle, present-extensible-structured-message-cards | Hybrid search, combined filters, semantic fallback, revision summaries, [CASREP history](../../../../../docs/integration/casrep.md) and raw provenance |
| [Private responses](../../../../../README.md#capabilities) | save-unsent-acknowledgement-drafts, prepare-structured-acknowledgements-and-track-status, val-security…fe513fcc | Account isolation across real session changes and formatted POC review. Sending is outside scope |
| [Notifications](../../../../../README.md#capabilities) | view-watch-desk-notifications | Publication failure/recovery and [cross-network notices](../../../../../docs/integration/xnet-notices.md) including stale acknowledgement and copy visibility |
| Accessibility and layout | val-a11y…a88024f6, …3658b70b, …a5d3a692 and …225bb3f1 check hierarchy, keyboard and contrast | Equivalent checks on newer dialogs, small screens and themes |
| [Settings and access](../../../../../docs/integration/settings-oidc.md) | No direct journey | Viewer/admin controls, revocation, private interests, Shift recommendations, station assignments, shared settings and hidden state |
| [Since last watch](../../../../../docs/integration/watch-catchup.md) | No direct journey | Frozen login briefing versus refresh, UTC cutoffs, undated traffic, individual and bulk review boundaries, late arrivals and reset |
| [Assigned work and conflicts](../../../../../docs/integration/meridian-planning.md) | [Separate replay script](../../../../../scripts/priority-3-browser.cjs) | Source versions, stale decisions, local moves, permissions and preservation of original evidence |

This inventory groups documented outcomes. It does not establish exhaustive requirement coverage, parser accuracy, operational acceptance or customer-site qualification.

## Earlier ten-case candidate results

Ten synthetic Chromium checks passed on Dec. 16, 2026 with one worker in 17.0 seconds. The three sidebar checks also passed separately in 8.3 seconds. There were no failures, skips, retries or flaky results. Each recording is under the sibling evidence directory outside the checkout. The [local Playwright config](playwright.config.ts) allocates a new temporary directory per run so reruns cannot overwrite earlier evidence.

| Documented behavior | Passing assertion in the candidate | Unverified boundary |
| --- | --- | --- |
| [Calendar export](../../../../../docs/integration/calendar-export.md) | [Download](calendar-export.spec.ts#L4) verifies stable revision IDs, point and interval bounds, exclusion counts, link privacy and hidden sync | Calendar application import and full-page search integration |
| Ship and event selection | [Filter and reopen](calendar-export.spec.ts#L26) checks the downloaded UID, empty selection and restored focus and defaults | Sidebar propagation from the full calendar |
| Inclusive UTC window | [Dates](calendar-export.spec.ts#L45) checks reversed dates, 42 versus 43 days and midnight exclusion | API window selection and recurring series |
| Partial reads | [Retry](calendar-export.spec.ts#L62) checks disabled download and partial-result warning | Real transport and server limits |
| Demo sync | [Retry after invalid counts](calendar-export.spec.ts#L73) checks request contents, stable identities and recovered status | CalDAV writes and server idempotency |
| [Fictional networks](../../../../../docs/integration/xnet-notices.md#behavior) | [Acknowledgement](notices.spec.ts#L21) checks new traffic, versioned retry and refreshed state | Server rejection of stale versions and persistence per user |
| Cleared notices | [History](notices.spec.ts#L57) checks disclosure, absent action and HIGH desk read count | Copy tracking, permission filtering and actual mail delivery |
| [Ship defaults](../../../../../docs/integration/settings-oidc.md#browser-calendar-preferences) and export | [Sidebar to file](ships.spec.ts#L5) checks selection, isolation of dialog edits, clearing and reset | Actual app URL and stored preferences |
| Sidebar filtering | [Group selection](ships.spec.ts#L36) checks hidden ships and mixed selection after collapse | Persistence between sessions |
| Roster validation | [Duplicate identifiers](ships.spec.ts#L60) prevent selection until retry returns a valid roster | Server roster construction and authorization |

The [fixture](fixture.tsx) renders the production sidebar, export panel and notice banner. The sidebar uses the production command hook and validator against a [fictional roster](roster.ts). [Service substitutes](services.ts) supply fictional identities, timeline data, settings and request adapters. [Browser routing](browser.ts) intercepts requests and rejects unexpected destinations. The harness uses isolated styling, actual React Query notice hooks, the real modal and real iCalendar generator. It bypasses the app shell, authentication, transport validation and storage.

## Earlier discovery before reconciliation

No existing application journey executed on either tree. Discovery on the baseline and candidate found the same 12 cases in the six focused files and the same 22 cases across the 15 files without Axe imports. The focused set is part of the 22. Full discovery exited 1 on both trees with six missing Axe imports. No full test count can be inferred from the failed listing.

The [calendar](../journey/pages/calendar.ts) and [message reader](../journey/pages/messages.ts) objects cover [controls](../journey/align-calendar-search-and-controls.spec.ts), [upcoming events](../journey/find-upcoming-events-and-review-gaps.spec.ts), [daily](../journey/read-the-daily-ship-schedule.spec.ts) and [weekly schedules](../journey/view-weekly-ship-schedule.spec.ts), [time zones](../journey/toggle-zulu-and-local-time.spec.ts) and [message inspection](../journey/inspect-message-records.spec.ts). The six files passed a focused strict TypeScript 7 check. Counting explicit expect and expect.poll calls in their source gives 159 before and 164 after. The candidate checks three selected record IDs in the URL and requires visible, populated raw text before comparing its exact contents across zone changes. Error guards, screenshots and teardown remain in place.

Source review identified likely failures that discovery cannot detect. The [calendar page](../../src/pages/calendar.tsx#L212) places Export calendar after Search schedule, while the controls journey expects Tab to focus Day. The page uses Date outside UTC, while older journeys expect Local date. Legacy Grid interval, Visible hours and Next upcoming events checks also lack matching labels in the current page. The [reader](../../src/components/message-reader.tsx#L106) displays raw text as a single block, while the inspection journey still expects a Time / Location label. Those assertions remain open for product review.

### Build and discovery blockers

The local caches do not supply a complete toolchain for OTIS 50975c1. No installation, network fetch or unpinned substitution was attempted for the application.

- The [Ark toolchain manifest](../../../ark/pipeline/toolchain/package.json) and [Bun lock](../../../ark/pipeline/toolchain/bun.lock) specify the npm packages @axe-core/playwright and axe-core 4.13.0 and @playwright/test 1.63.0. The cached Ark profile has Playwright Test 1.64.0 without Axe. The matching Playwright core 1.63.0, Chromium 1243 and FFmpeg 1011 are present. A core library alone does not supply the test package.
- The [UI package manifest](../../../package.json) and [Bun lock](../../../bun.lock) require npm packages @connectrpc/connect and @connectrpc/connect-web 2.2.0, d3-geo 3.1.2, moment-timezone 0.6.6, react-big-calendar 1.20.0 and topojson-client 3.1.0. These direct runtime pins were missing from the inspected Bun and Ark caches.
- The [Go module](../../../go.mod#L9) and [checksums](../../../go.sum) require github.com/go-chi/chi/v5 v5.5.0 from the Go module cache or proxy. Only v5.3.2 was extracted. The v5.5.0 lock file did not include the module.
- The [Ark handoff](../../../docs/ark-handoff.md#local-development) identifies the compatible Defense Unicorns Ark checkout as the source of the CLI and framework. One development binary was found outside PATH with unverified compatibility. The prepared bin/app and embedded UI are absent. The optional structured reference fixture comes from the [original export](../../../../../docs/integration/ark-export.md) and was left absent.

### Recording existing application journeys

The [local launcher](record-journeys.mjs) stages the selected checkout and its prepared bin/app under a new system temporary directory outside Git. It binds the [Ark error guard](../../../ark/pipeline/journey-test/index.mjs), disables uploads and uses the [per-test seed and SQLite helper](../../../ark/pipeline/journey-process.ts) with [loopback readiness](../../../ark/go/pkg/server/server.go#L228). The [recording config](journeys.config.ts) inherits the protected configuration and sets one worker and video on. Each run prints its evidence directory. Recordings go to results/<case>/video.webm and the report goes to results/report.json.

From a disposable prepared apps/watch-desk directory, the following commands list and then run its existing journeys. OTIS_JOURNEY_MODULES points to an already populated matching toolchain node_modules if it is outside ark/pipeline/toolchain. The baseline can use the same launcher by absolute path because it reads specs and binary from the working directory. Only discovery and a separate synthetic recording probe were verified here. The probe passed in 1.6 seconds with cached Playwright Test 1.64.0 and Chromium 1255.

```sh
node ui/tests/local/record-journeys.mjs --list
node ui/tests/local/record-journeys.mjs
```

## Synthetic reproduction

From apps/watch-desk with Bun, Playwright Test, Chromium, FFmpeg and the UI dependencies already available, the command below runs only the synthetic checks so it needs no application server. OTIS_CHROMIUM can select an existing headless browser executable. This run used Bun 1.4.4, Playwright 1.64.1, Chromium headless shell revision 1255 and FFmpeg revision 1013. Playwright's default Chromium revision 1248 was unavailable. A disposable runner used links to existing cached packages and byte-identical copies of the tested files. No dependencies were installed.

```sh
node node_modules/@playwright/test/cli.js test -c ui/tests/local/playwright.config.ts --workers=1
```
