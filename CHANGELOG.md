# OTIS changelog

## Unreleased

### Upgrade

Deploy the API and Watch Desk together. [Interface catalog 2.0.0](docs/schemas/README.md)
requires clients to send the user's current `stationRevision` as the string
`expectedStationRevision` when setting or clearing a station. Reload the
user after HTTP 409 and review the change before saving again. The parsed
message ICD and stored counter format are unchanged.

### Fixes

- State migration checks both destinations before importing records and requires
  successful readback and refresh of both indices before recording completion.
- Rendered UDS manifest validation still runs under optimized Python.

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
