# Meridian conflict replay

**Application execution is prohibited.** The [suite guard](conflict.meridian.ts#L10) always stops before browser fixtures or HTTP checks because no trusted launcher owns the complete stack. Only offline checks and discovery are available.

This separate Playwright project ports OTIS [priority-3-browser.cjs](../../../../../scripts/priority-3-browser.cjs) at 50975c1 (Dec. 16, 2026). One stateful test preserves decision order. Rejection and acceptance must see the same fixed source and actor history. The original script and the Go journey suite remain available independently.

## Outcome mapping

| Original browser check | Playwright evidence in [the port](conflict.meridian.ts) |
|---|---|
| Conflict and amended source | Verify P-01, exact overlap and alternative, provisional status, no early acceptance, one local block and its planning anchor. Verify the fixed UTC interval, same-origin message link, pinned manifest key, on-disk amendment hash and the Nov. 10 Day return. The file hash does not verify the server’s stored bytes. |
| Reject then reload | Check the rejection reason, actor and timestamp text, unchanged evidence URL, continued conflict and 10:45–11:15 local interval. |
| Accept then reload | Check both history entries and reasons, removed conflict, fixed 10:30–11:15 source and moved 11:15–11:45 block. |
| Week and Month | Verify the active view, exactly one separately authored block and both times. The [page object](planning.ts) uses the event key prefix to count all placements because Week uses a button and Day and Month use links. |
| Date and ship scope | Require a successful canonical timeline POST, matching UTC date, explicit ship filter when supplied, selected view, enabled Refresh and no load error before checking absence on Nov. 11 and for Halyard. Verify the restored Meridian block and panel on Nov. 10. |
| Narrow navigation | At 390 by 844, verify the local interval and reach the Task queue through Assigned work. Uncaught page errors and attempted off-origin browser requests fail the test. |

## Audit at 50975c1

The original conflict, both decisions, retained history, unchanged source, five success screenshots, view and filter checks, narrow navigation and page-error assertion remain in [the port](conflict.meridian.ts). Playwright records steps, timings and errors in its JSON reporter. The standalone script’s custom results fields and file layout differ. No application outcome has been verified by the offline audit.

- [Calendar](../../src/pages/calendar.tsx#L108) clears its busy state on a failed timeline request. The old enabled-button check could therefore pass on an error screen. [MeridianCalendar.open](planning.ts) now waits for the matching read and checks the rendered state. The [ship filter](../../src/components/ship-calendars.ts#L66) uses command IDs without the unit prefix.
- [Demo login](../../../../../backend/crates/parse-command-server/src/web.rs#L117) redirects to [Shift with a return target](../../../../../backend/crates/parse-command-server/src/web.rs#L220). The former check accepted any non-auth path. The port now requires the original origin and Calendar return. [Source links](../../src/components/calendar-links.ts#L16) also require exactly one record and one return destination.
- [Personnel planning](../../src/components/personnel-planning.tsx#L120), [navigation](../../src/components/navigation-menu.tsx#L17) and [Task queue](../../src/pages/assigned-work.tsx#L327) retain their named roles. [EventContent](../../src/components/day-timeline.tsx#L165) switches between a Week button and a link. Counting the shared event key catches duplicate placements across those roles.
- The [evidence checks](isolation.ts) revalidate inherited worker destinations, reject Git worktrees and bare repositories, and reject symlinked report or results paths. A valid URL, single worker and stage declaration still cannot enable application execution.

## Offline checks

From apps/watch-desk with Node 24 and the prepared local Playwright modules, these commands exercise fixture guards and discover the spec without contacting an application.

```sh
node --test --test-concurrency=1 ui/tests/meridian/isolation.test.mjs ui/tests/meridian/ownership.test.mjs
node node_modules/@playwright/test/cli.js test -c ui/tests/meridian/playwright.config.ts --list
```

The [negative controls](ownership.test.mjs) invoke the real runner with a nonexistent browser executable and a private temporary home. They expect a specific prohibition before any page or request. The seven cases supply no claim, an expired claim, four individual resource mismatches and a consistent self-report. OTIS_MERIDIAN_EVIDENCE is a test-only input that the application runner ignores. These checks establish unconditional refusal. They cannot establish the authenticity, expiration or identity checks of a future verifier.

## Why execution is blocked

The [original replay](../../../../../scripts/priority-3-browser.cjs#L7) accepts an origin. The [HTTP exercise](../../../../../backend/tools/replay_priority3.py#L121) checks demo access and the [scenario seeder](../../../../../backend/crates/parse-command-server/examples/priority_scenario.rs#L94) checks the revision, index prefix and loopback host. None creates and retains exclusive control of the entire stack. The [CI check](../../../../../scripts/ci/checks.sh#L10) owns disposable search and a test container for backend tests. It does not launch the browser proxy and a dedicated serving Rust application. The [Ark helper](../../../ark/pipeline/journey-process.ts#L61) starts the reference binary with SQLite.

| Resource | What the existing evidence can establish | Missing binding |
|---|---|---|
| Proxy | An explicit loopback URL restricts the address. [The web proxy](../../../deploy/nginx.conf#L24) forwards requests to a separate upstream. | No run-owned listener handle or verified upstream connection ties the proxy to a new Rust process. A local tunnel could forward to a shared deployment. |
| Rust | [Health and readiness](../../../../../backend/crates/parse-command-server/src/web.rs#L245) describe backend state. The local-demo session and fictional amendment can match many deployments. | No launcher retains the unique child handle, process start identity, private network and verified dependency configuration. The [writer lease](../../../../../backend/crates/parse-command-server/src/main.rs#L48) coordinates writers within an index. It grants no ownership of that index. |
| Search | Fresh-looking records and a matching scenario hash identify data. [Publication](../../../../../backend/crates/parse-command-server/src/publisher.rs#L332) sets shared aliases. | No independently identified, newly created search node and cluster are bound to the Rust process. Fresh index names alone leave cluster-wide resources shared. |
| Storage | The [default Compose configuration](../../../../../docker-compose.yml#L101) includes a named volume and an external mail network. | No exclusive creation records or teardown handles cover every backing mount, custody, application state and search data. A project name cannot exclude pre-existing volumes or shared mounts. |

## Conditions for a future launcher

A future disposable launcher would need to create the private network, empty storage, search node, server and proxy itself. It would retain live resource handles and an independent inventory until teardown so a test cannot substitute a different endpoint, reused process, cluster or volume. Its trusted control channel would bind each resource and the proxy-to-server-to-search path to the same fresh run, source revision and conflict stage. Caller-written files, labels, timestamps and environment flags alone cannot establish that chain.

Before any application contact, the launcher would need to check the binding, lifetime, revocation and exclusive-use state against its own live handles, rejecting missing, expired, replayed, replaced or mismatched resources. The launcher's lifetime must cover both decisions to prevent a resource swap between checks. Isolation must also exclude mail, external egress and unrelated workloads because browser routes cannot govern backend traffic. Teardown would act only on handles that still belong to this run.

There is no positive authorization path today. No readiness probe, demo sign-in, manual declaration, standalone-script fallback or offline success grants permission to execute the application. The original browser script and historical snapshot are separate artifacts outside this guard.

## Evidence handling

The [configuration](playwright.config.ts) directs Playwright reports and any future recordings to a fresh temporary directory outside Git. Discovery and the expected guard failures create no browser videos. The [other application and privacy journeys](../local/RECONCILIATION.md) remain unverified. Offline checks do not establish customer readiness.
