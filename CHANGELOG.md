# OTIS changelog

## Unreleased

### Upgrade

Deploy the API and Watch Desk together. [Interface catalog 2.0.0](docs/schemas/README.md)
requires clients to send the user's current `stationRevision` as the string
`expectedStationRevision` when setting or clearing a station. Reload the
user after HTTP 409 and review the change before saving again. The parsed
message ICD and stored counter format are unchanged.

### Security

- The server uses RSA 0.10.0 through a [pinned OpenID Connect revision](https://github.com/ramosbugs/openidconnect-rs/commit/b2ed575efc89cce89a7e6dfc8a51362d9fa98fd4)
  addressing [RUSTSEC-2023-0071](https://rustsec.org/advisories/RUSTSEC-2023-0071.html).
  Offline builders need the Git source in addition to registry archives.
  The release check verifies the exact Git reference in the source SBOM.

### Fixes

- Timeline and search filters compare timestamps at the same UTC precision.
  Whole-second records now match the correct side of a fractional cutoff.
- Legacy routing migration rejects partial scans, repeated cursors and failed
  shard refreshes before creating a routing policy.
- State migration checks both destinations before importing records and requires
  successful readback and refresh of both indices before recording completion.
- Optimized Python retains all UDS manifest, bootstrap and search checks.
  Bootstrap requires the same model and 384-dimensional inference on each run.
- Search verification checks the current v2 keyword alternatives and the
  embedding readiness filter before checking hybrid rank scores.

- Chart panning follows one pointer and ignores zero-width views.
- The API rejects malformed assignment counters and incomplete OIDC callbacks.
- A completed state scan cannot silently restart at the first record.
- Concurrent station edits can no longer overwrite a more recent assignment.
- Account and station changes preserve their shared access history. A full
  history blocks further changes until the operator archives it.
- An individual failed embedding no longer marks the inference service down.

### Operations

- Administrators can inspect Prometheus metrics and correlate request IDs
  with structured server logs. An optional [Helm overlay](deploy/helm/monitoring.example.yaml)
  enables authenticated Prometheus scraping, five alerts and OTLP trace export.
- [Verification and release checks](scripts/ci/README.md) cover the server,
  client, contracts, deployment templates and versioned Helm candidates.
