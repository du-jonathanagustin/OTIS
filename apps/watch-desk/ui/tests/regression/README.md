# Watch Desk browser checks

The [live suite](live.spec.ts) checks the Rust application at 390 and 1280 pixels in Chromium, Firefox and WebKit. The [visual suite](visual.spec.ts) compares six Chromium screenshots against synthetic references at the same widths. It intercepts every browser request, so real messages and accounts never enter the reference images.

## Prepare the tools

Run the UI check at the repository root with the [prepared Ark toolchain](../../../../../scripts/ci/README.md) to build the current production bundle. From the app directory, install the browser versions paired with its Playwright runner so the tests use matching executables. The install command preserves browsers cached for other workspaces.

```sh
bash scripts/ci/checks.sh ui
cd apps/watch-desk
PLAYWRIGHT_SKIP_BROWSER_GC=1 node node_modules/@playwright/test/cli.js install chromium firefox webkit
```

## Check appearance offline

The committed baselines use macOS and Chromium. Run the following comparison from the app directory to catch changes to search results, dark navigation and the message builder. The fixture fixes the clock, locale and appearance preference to keep unrelated changes out of the comparison.

```sh
node node_modules/@playwright/test/cli.js test -c ui/tests/regression/playwright.config.ts visual
```

For an intentional visual change, rerun with `--update-snapshots` and review each changed PNG before committing it so accidental layout changes do not become the new reference.

## Check the Rust demo

Use a dedicated [Meridian planning exercise](../../../../../docs/integration/meridian-planning.md) with the built UI and Rust API on one loopback origin. Run the checks after the conflict stage or acceptance and before cancellation so the calendar contains the test plan. The suite signs in as the demo administrator and reads the exercise. It leaves the decisions to the [standalone planning replay](../../../../../scripts/priority-3-browser.cjs).

```sh
export PRIORITY_3_BASE_URL=http://127.0.0.1:18440
node node_modules/@playwright/test/cli.js test -c ui/tests/regression/playwright.config.ts live
```

If macOS reports “Could not find profile folder” when launching Firefox, prefix the runner command with `CFFIXED_USER_HOME="$(mktemp -d)"` to give the browser a writable private profile location. This resolved startup on the restricted test host and both Firefox widths passed.

The live checks cover keyboard focus, selection, validation, page width and axe's automated WCAG A and AA rules on eleven screens and states. They do not establish full WCAG conformance. The separate [Meridian port](../meridian/README.md) retains its execution guard.
