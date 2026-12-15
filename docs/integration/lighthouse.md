# Browser performance

On 15 December 2026, Lighthouse 13.8.0 ran in Chromium 156 against a
rootless Podman deployment with a local synthetic mailbox. The initial UI
matched [b7898f7](https://github.com/du-jonathanagustin/OTIS/tree/b7898f7).
The optimized UI and backend ran at
[165bd2b](https://github.com/du-jonathanagustin/OTIS/tree/165bd2b).

The optimized columns are medians of three cold loads per route after
other test workers exited. LCP is largest contentful paint, TBT is total
blocking time and CLS is cumulative layout shift. Initial traces timed out
waiting for page load. They recorded all static files, but the initial
score and timing estimates are unreliable. The bytes include traffic
observed in each trace, including any polling before the timeout.

| Route and profile | Initial bytes | Optimized bytes | Saved | Performance / 100 | LCP | TBT | CLS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Messages on mobile | 3,038 KiB | 574 KiB | 81.1% | 80 | 4.3 s | 299 ms | 0.025 |
| Messages on desktop | 3,038 KiB | 574 KiB | 81.1% | 99 | 0.9 s | 3 ms | 0.002 |
| Calendar on mobile | 3,026 KiB | 570 KiB | 81.2% | 78 | 4.4 s | 295 ms | 0.058 |

Accessibility and best practices scored 100 in each optimized run. SEO
scored 66 because this internal site disallows crawling. Keep the access
checks in place regardless of crawler policy. Automated checks cover only
part of accessibility. On mobile the main remaining costs are JavaScript
execution and render-blocking styles, including embedded fonts. The Ark
builder produces one application bundle.

A separate set of three runs during concurrent mutation testing produced
median performance scores of 71 for messages on mobile, 98 on desktop and
67 for calendar on mobile. Two calendar runs flagged CPU contention. Treat
these lab measurements as reproducible scenarios for comparison. Validate
real devices, mailbox sizes, identity and site latency separately.

## What changed

- Set `NODE_ENV=production` for the packaged UI build. Minification alone
  previously shipped React's development runtime.
- Compress static assets in both Nginx configurations. The main script
  transferred 411,069 bytes with gzip, down from 2,198,884 bytes. The
  same-origin session route remained uncompressed. Both returned
  `Cache-Control: no-store`.
- Use the existing small image on the sign-in screen and in the header.
  The full logo remains on About. Reserve space for results during loading.
- Abort session checks on unmount and ignore late responses before refresh.

## Repeat

Use the [local delivery check](combined-stack.md#local-delivery-check) and
serve the production bundle through the packaged proxy. Point `ORIGIN` at
the configured local demo origin. Confirm the authenticated list and
calendar render first. Run the following in an empty results directory
with Lighthouse 13.8.0 on the path and Chromium installed.

```sh
set -eu
: "${ORIGIN:?Set the local demo origin}"
audit() {
  route=$1
  profile=$2
  iteration=$3
  shift 3
  lighthouse "$ORIGIN/$route" "$@" --chrome-flags="--headless --disable-gpu" \
    --max-wait-for-load=90000 --only-categories=performance,accessibility,best-practices,seo \
    --output=json --output-path="./$route-$profile-$iteration.json"
}
for iteration in 1 2 3
do
  audit messages mobile "$iteration"
  audit messages desktop "$iteration" --preset=desktop
  audit calendar mobile "$iteration"
done
```

Use default simulated throttling. Check the final URL, API response
statuses, page content and run warnings. Keep raw reports local since they
can contain screenshots, session-related URLs and mailbox content.
