# Settings, OIDC, and hidden application state

The Rust server implements native OpenID Connect authorization code flow with PKCE
S256 against an enclave-local Keycloak issuer. The browser holds an opaque cookie;
provider tokens are encrypted with XChaCha20-Poly1305 in hidden OpenSearch state.
This document describes the implementation contract. Local IdP deployment and
end-to-end acceptance results are recorded separately; a compile is not an SSO test.

## Access and settings

Only the configured Admin or Viewer IdP groups grant access. Admin takes precedence.
Viewers can search/read, create their own unsent acknowledgement drafts, save their
own timezone, and mark their own notifications read. Admin also edits shared
settings and can disable, enable, or revoke a user's local sessions. Admin has no
implicit access to other users' private drafts. Stable ownership derives from
issuer + subject; email and username are display attributes.

Admins open Settings from the small gear at the right of the header. The compact
modal contains Preferences, Command, AI and Users. Escape or the close button
returns focus to the gear; unsaved edits survive closing and reopening within the
same page session. Viewers retain Preferences in the account menu. Shared values follow
[`settings.schema.json`](../schemas/settings.schema.json). The shared timezone is
UTC; each user may select an IANA zone. Calendar boundaries, issue-date filters,
clock, message presentation, and notifications use that preference. Stored source
instants and generated USMTF drafts remain UTC. Existing drafts are preserved.
Settings version 2 adds the Watch Desk fields `turnoverUtc`, `defaultShips`,
`operationName` and `groupCommand`; stored version 1 documents load with their
defaults. The first `commandIds` entry is the own ship shown in the header and
`shipName` is its display name. With `PARSE_COMMAND_WATCHDESK_DEMO=true`, an empty
store is seeded from the fictional roster in `backend/config/watchdesk-demo.json`.
An absent outgoing command or action authority blocks new draft generation.
Sending remains unavailable and does not create a sent timestamp.

All `/api/v1/settings/{operation}` operations use JSON POST and authenticated
same-origin cookies. Mutations require an exact configured `Origin`.

| Operation | Access | Request / result |
|---|---|---|
| `get` | Both | Shared settings + opaque `revision`; Viewer response omits AI configuration |
| `preferences` | Both | Own `{timezone}` |
| `save-preferences` | Both | `{timezone}` |
| `options` | Admin | Indexed command IDs, approved model endpoints and credential references |
| `update` | Admin | `{settings, revision}`; stale saves return 409 |
| `suggestions` | Both | Operation/exercise names found in published messages, with line citations; dismissed ones omitted |
| `use-suggestion` | Admin | `{suggestion, revision}`; sets `operationName` through the `update` checks; the audit entry records the citations |
| `dismiss-suggestion` | Admin | `{suggestion, revision}`; hides the suggestion for all users |
| `test-ai` | Admin | Test saved connection with bounded `GET /models`; no source content sent |
| `users` | Admin | `{after?}`; up to 50 users with `nextAfter` |
| `update-user` | Admin | `{user, revision, action: enable\|disable\|revoke}` |

`PARSE_COMMAND_AI_ENDPOINTS` is a deployment-controlled comma-separated allowlist
of enclave-local OpenAI-compatible base URLs, normally ending `/v1`.
`PARSE_COMMAND_AI_SECRET_REFS` lists allowed environment variable names beginning
`PARSE_COMMAND_AI_SECRET_`. Resolve credentials on the server; never submit secret
values through Settings. No public provider or default remote endpoint is configured.

## Station and responsibility scope

Native user records also hold station assignments, department responsibilities
and account relevance preferences. `GET /api/v1/auth/session` returns this profile
for an already authenticated session. Account preferences use
`PATCH /api/v1/account/settings`; Admin station updates use `GET /api/v1/users`
and `PATCH /api/v1/users/{id}`. Station changes cannot grant an IdP role or alter
the native enablement/revocation policy.

`PARSE_COMMAND_REQUIRE_STATION_ASSIGNMENT=true` requires an assigned station
before scoped message access. It defaults off in local Compose; the UDS example
enables it. Responsibility definitions carry explicit categories; names do not
infer access. Assigned scope applies to search, detail, evidence, related messages,
notifications and canonical private state. Personal relevance preferences may
narrow that scope. Paging windows bind its current value.

Shared watch context lives on `/watch-settings`, separate from the administrator
Settings modal. Login briefings capture a frozen availability window; token
refresh does not move it. See [watch planning](main3-sync.md) and the
[Rust application API](rust-application-api.md#watch-station-and-briefing-apis).

## Keycloak / UDS client contract

| Setting | Local test value |
|---|---|
| Public application origin | `https://parse-command.uds.dev` |
| Issuer | `https://sso.uds.dev/realms/uds` |
| Client | `parse-command`, confidential, standard code flow enabled |
| Exact redirect URI | `https://parse-command.uds.dev/auth/callback` |
| Web origin | `https://parse-command.uds.dev` |
| PKCE | S256 required |
| Group claim | `groups`, full paths, included in ID tokens |
| Allowed groups | `/Parse Command/Admin`, `/Parse Command/Viewer` |
| Direct access / implicit grants | Disabled |

For UDS packaging, use native `Package.spec.sso` registration and mount its generated
client secret in Rust. Do not enable the Authservice selector for this application:
Rust validates the OIDC flow, session, role and ownership itself. The [UDS packaging](../../deploy/uds/README.md) follows this native-client
contract; its pre-rebase Authservice validation remains historical evidence.

Apply `compose.oidc.yml` only after provisioning the client, trusted HTTPS ingress,
DNS and secret files. `PARSE_COMMAND_SSO_SECRETS` names a private directory outside
Git containing `client-secret`, a random **32-byte binary** `session-key`, and the
IdP root `ca.pem`, readable only by the server UID. Preserve the encryption key
across restarts; replacing it invalidates encrypted sessions. Never disable TLS
validation to connect to a test IdP. Provider discovery, JWKS and token calls must
remain on the configured issuer's HTTPS origin, with redirects disabled.

Routes: `GET /auth/login`, `GET /auth/callback`, `GET /auth/session`,
`POST /auth/refresh`, `POST /auth/logout`. HTTPS cookies are Secure, HttpOnly,
SameSite=Lax, host-only, Path=/; login transactions have one-use state, nonce, PKCE,
and an initiating-browser binding. CSRF checks reject missing/mismatched Origin on
POST. The UI fails closed on authentication errors. Session checks on focus conceal the private view until validation completes; an opaque owner/role scope remounts the application and its cache after an account or role change. OIDC mode disables demo role
selection and automatic demo identity; it never falls back during an IdP outage.

The session response distinguishes `expiresAt` (access-token validity) from
`sessionExpiresAt` (the IdP's refresh/session deadline, or null for no stated
deadline). Access-token expiry prompts renewal on user activity; it does not
by itself replace the page with a sign-in screen. Pointer, keyboard and scroll
activity can renew tokens. An idle tab does not renew in the background and
closes its private view at the IdP session deadline. API requests still reject
expired access tokens and locally disabled or revoked users.

While an idle tab's access token is expired, application requests wait locally
for activity-triggered renewal instead of polling with an invalid token. Waiting
requests retain their account/role scope, honor cancellation and are discarded
on expiry, failed renewal or an account/role change. The queue is bounded at 128;
waiting itself never refreshes a token or extends the session.

Access/ID token validity controls authenticated requests; refresh uses Keycloak's
returned expiry and refresh token rotation. No independent app idle or maximum
session limit is imposed. Only explicit user activity renews sessions; background
polling does not. User enablement and revocation epochs are read in real time on
every request. Group changes are applied with newly validated IdP claims on token
renewal. Local logout deletes the application session. Realm-wide / RP-initiated
logout and back-channel logout are not claimed by this implementation.

The approved local test inactivity limit is **15 minutes**. Keycloak's `uds`
realm SSO idle timeout and the Parse Command client idle override are 900 seconds;
the existing 10-hour maximum and 60-second access-token lifetime are unchanged.
Local setup/reapplication lives outside Git at
`../uds-local/tools/configure-session-timeout.py`.

## Storage and migration

Runtime persistence is entirely OpenSearch:

- `.parse-command-state-v1`: users, settings/audit, encrypted sessions, preferences,
  drafts/history, notifications/read state, bounded search windows and migrations.
- `.parse-command-custody-v1`: raw email receipts, mailbox cursors, parse projections,
  audit/publication outboxes, retries and lifecycle history.

Station metadata and responsibilities use the application-state index. Custody
also retains explicit routing bindings and the bounded availability ledger that
atomically records arrival sequences for login briefings. Old issue dates remain
separate from arrival times.

Both indices are hidden, strict, one primary shard, zero replicas for the laptop
profile, and request-durable translogs. Payloads are unindexed; only the small state
envelope is searchable. Hidden indices are not an authorization boundary: prevent
untrusted clients from reaching OpenSearch, and keep its local demo port loopback.
Production transport/access policy must protect both message and state indices.

Realtime GET + optimistic concurrency protects mutations. Receipt persistence must
succeed before cursor advancement. Parse/projection and publication steps are
replayable with stable IDs; failed or ambiguous delivery stays pending. A single
server lease prevents overlapping workers; it is renewed every five seconds with
a 30-second expiry and fails closed on loss. After an abrupt stop a replacement
waits for up to 30 seconds for that lease to expire, then refuses to start if a live peer still holds it. Ephemeral records expire in bounded batches.
Custody/history are not silently purged. Capacity uses retained serialized bytes
and receipt count; disk/translog headroom must be monitored separately. The existing
365-day message retention policy does not apply to application state.

Existing OpenSearch revisions also require a verified routing-policy binding.
`backend/tools/migrate_routing.py` inspects retained custody read-only by default
and supports create-only binding after validation with writers stopped. Follow
[the intake routing procedure](../../backend/INTAKE.md#source-routing-and-fictional-fixtures);
do not reset custody or guess routing from names or contacts.

Migration tool: `backend/tools/migrate_state.py`. It opens SQLite **read-only** as a
snapshot import source; neither Rust runtime crate depends on SQLite.

1. Build/test the replacement before stopping writers.
2. Stop the old server; retain its image and volumes. Use SQLite's backup API for
   each live database, including WAL state, to external private snapshot files.
3. Run the migration without `--apply` to inspect counts. Rehearse against isolated
   hidden indices. Never use live mutable SQLite files with `immutable=1`.
4. Use distinct hidden indices and the OpenSearch origin URL without credentials,
   a path or redirects. Run with `--apply`. The importer verifies both schemas and
   checks for incompatible completion markers before importing records. It compares
   each batch with the stored documents and refreshes both indices before writing
   completion markers with snapshot and normalized-content hashes. If interrupted,
   retry with the same snapshots. Wait for both markers before starting the server.
5. Set `PARSE_COMMAND_REQUIRE_STATE_MIGRATION=true` for an adopted deployment and
   start the coordinated release. This prevents workers starting with an incomplete
   import. Verify counts, cursor, drafts, histories, search and intake after restart.
6. Keep both source snapshots and old named volumes. Rollback requires stopping the
   new writers first; reconcile messages received since cutover before returning to
   the older snapshot. Do not delete volumes or change shared Git history.

Example (paths are local snapshot files, not production defaults):

```sh
python3 backend/tools/migrate_state.py \
  --private /secure/snapshot/private.sqlite \
  --custody /secure/snapshot/custody.sqlite \
  --state-index .parse-command-state-v1 \
  --custody-index .parse-command-custody-v1 --apply
```

Existing demo owners migrate to `demo:<previous-owner>`. For reviewed snapshots
from the previous UDS implementation, pass `--preserve-oidc-owners` to retain
canonical `oidc:<64 lowercase hex>` owners, whose issuer/subject hash matches
the native OIDC implementation. Without that explicit opt-in, OIDC-looking
owners fail migration rather than becoming unreachable demo owners. Malformed
OIDC owners always fail. The source issuer, subject provenance and group policy
must be verified first; display names/emails never authorize reassignment.
Migrated OIDC rows grant no Admin role; native login validates current IdP
claims before establishing access.

Earlier watch accounts, preferences, responsibilities, watch context and custody
routing/availability are imported only when supported and unambiguous. Unknown
tables, unresolved `local` timezone values and ambiguous owner/routing mappings
stop the import for review.

SSO owners are distinct;
there is no automatic transfer based on matching names/emails. Demo sessions and
short-lived search cursors are invalidated; drafts, preparations, orphan records,
notifications/read state, raw hashes and lifecycle history are preserved.

## Browser calendar preferences

Calendar display preferences are stored in IndexedDB on the current browser,
keyed by the server-verified user/role scope. They include Day/Week/Month, ship
selection, layout, interval, separate Day/Week zoom, and the Ships and Since last
watch panel states. Panels start closed without a saved choice.
Selecting ship Defaults resumes the shared setting instead of storing its current
resolved value. Message content, authentication tokens, dates, and search text are
not stored in this preference database.

Opening Calendar starts on today with an empty search. Explicit URL parameters
take precedence over saved preferences, preserving message return links and
shared calendar links. Preferences load before calendar data requests; unavailable
browser storage falls back to in-memory defaults for that visit. Server-side
preferences, settings, and operational state remain in OpenSearch.

## Checks

```sh
cargo test --workspace --manifest-path backend/Cargo.toml
cargo clippy --workspace --all-targets --manifest-path backend/Cargo.toml -- -D warnings
PARSE_COMMAND_TEST_OPENSEARCH_URL=http://127.0.0.1:9200 \
  cargo test -p parse-command-intake -p parse-command-server --tests \
  --manifest-path backend/Cargo.toml -- --include-ignored
```

Integration tests create/delete only uniquely named `.parse-command-test-*`
indices; they exercise actual OpenSearch, including realtime CAS, custody replay,
private ownership, revocation, preferences, notification replay and pagination.
Do not treat the default test suite's explicitly ignored integration tests as run.

Local verification and remaining release gates: [settings-oidc-verification.md](settings-oidc-verification.md).

## Personal recommendations

Account & settings accepts up to twelve tags and a short description. Saving
uses the local MiniLM ingest pipeline in simulation mode. The embedding and
its model hash stay in an owner-specific hidden state record. The account
profile returns only the signed-in user's text, never the vector. Clearing
interests deletes that record and works during a model outage.

Shift shows live recommendations separately from its frozen briefing. Up to
twenty nearest ready passages are filtered by the effective station scope,
then matched to canonical revisions. A second scope check precedes display.
The first five distinct readable matches are linked by revision.
