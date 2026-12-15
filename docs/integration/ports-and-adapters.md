# Application ports and adapters

OTIS is a modular monolith. The Rust [application crate](../../backend/crates/parse-command-application/src/lib.rs)
owns use cases and business rules. Modules follow the language of the work.
A bounded context defines what a term means, who can change it and which
rules hold together. Several related modules can share a context. The
server runs these contexts in one process. The intake CLI can also drive
the mailbox use case.

## Context map

| Context | Vocabulary and ownership | Relationship to other contexts |
| --- | --- | --- |
| Identity and access | An account owns an assignment revision, session epoch and personal selection. A role grants permissions. Effective visibility intersects the assignment and selection. | Authentication establishes the actor. Readers apply the resulting visibility to every source read. |
| Intake and custody | A receipt identifies a delivery to one mailbox. The mailbox journal owns its cursor, retries and preserved bytes. | The parser produces a versioned interpretation. Multiple receipts can refer to the same source. |
| Publication | An outbox job owns one target document, its attempts and delivery history. A claim, an acknowledgement and a committed message are distinct states. | Reads projections from custody. Publishes canonical revisions and derived passages. Only a confirmed message contributes to availability. |
| Search and discovery | A ranked window belongs to one query, reader and visibility snapshot. An excerpt belongs to an exact message revision. | Reads passages, then checks current canonical documents. A stale revision, excluded source or denied record loses its excerpts too. |
| Watch and notifications | An inbox has a read position and individual version markers for one authorized scope. A login window captures a separate availability boundary. | Consumes published availability. Reading a notice does not acknowledge or alter the underlying message. |
| Planning and calendar | A linked change identifies source evidence. A planning decision belongs to a versioned workflow. An exported calendar event has its own UID. | Reads authorized evidence. Scheduling, reviews and exports keep the source unchanged. |
| Drafting | An owner controls a private draft revision. | A conditional write prevents a stale editor from replacing a newer draft. Saving a draft does not publish a message. |
| Enrichment | A summary derives from one verified source. A recommendation depends on the current reader's interests and permissions. | The model and catalog ports return derived content. Only the authorized source supplies the underlying evidence. |

A **revision** has a local meaning. A message revision identifies immutable
evidence, an assignment revision detects competing edits and a notice
version decides whether a change is unread. Never substitute one for
another. HTTP payloads, generated contracts, provider claims and index
documents are translated at the adapters.

## Dependency direction

```mermaid
flowchart LR
    Client[React client] --> API[HTTP and Connect adapters]
    Worker[Mailbox and publication workers] --> Core
    API --> Core[Application use cases and domain rules]
    Core --> Ports[Application-owned ports]
    Mail[IMAP adapter] -. implements .-> Ports
    Index[OpenSearch adapter] -. implements .-> Ports
    Model[Inference adapter] -. implements .-> Ports
```

Solid arrows show calls. Dashed arrows show implementations of inward-facing
interfaces. Use a port when the application controls a sequence of external
operations. For a local decision, pass values to a pure function and let the
adapter persist the result. Simple projections can stay in the adapter.
Adapters own credentials, transport limits, timeouts and conditional
writes. The parser host and its contributor traits remain independent of
transport. Keep generated wire objects at the adapters.

| Use case | Application boundary | Adapter responsibilities |
| --- | --- | --- |
| [Account access](../../backend/crates/parse-command-application/src/accounts.rs) | Role, assignment change, session invalidation, personal selection and visibility | [Account handlers](../../backend/crates/parse-command-server/src/accounts.rs) validate identity, resolve references and apply a conditional write. [Station](../../backend/crates/parse-command-server/src/station.rs) translates visibility into index filters. |
| [Mailbox polling](../../backend/crates/parse-command-application/src/intake.rs) | Inbox, Custody, clock and cancellation | Intake binds the connected mailbox and account journal. |
| [Publication](../../backend/crates/parse-command-application/src/publication.rs) | Replay policy, claim, retry delay, confirmation and completion | [Publisher](../../backend/crates/parse-command-server/src/publisher.rs) maps bulk responses, verifies conflicts and commits the version it claimed. |
| [Ranked search](../../backend/crates/parse-command-application/src/search.rs) | Catalog, query, exact revision, excerpt limits, ordering and pages | [ScopedCatalog](../../backend/crates/parse-command-server/src/search.rs) applies authorized filters to both reads. The API owns inference capacity, tokens and response formatting. |
| [Inbox reads](../../backend/crates/parse-command-application/src/notifications.rs) | Read progress and retention | [Notification handlers](../../backend/crates/parse-command-server/src/notifications.rs) authorize snapshots and retry owner-scoped writes. |
| [Draft edits](../../backend/crates/parse-command-application/src/drafts.rs) | Revision check and change plan | The server assigns IDs and persists the private shelf conditionally. |
| [Summaries](../../backend/crates/parse-command-application/src/summary.rs) and [recommendations](../../backend/crates/parse-command-application/src/recommendations.rs) | Source, model and recommendation catalog | Verify preserved text, invoke the local model and fetch authorized titles. |
| [Linked changes](../../backend/crates/parse-command-application/src/anchor_lineage.rs), [planning](../../backend/crates/parse-command-application/src/pb4t) and [calendar export](../../backend/crates/parse-command-application/src/calendar.rs) | Version resolution, scheduling, iCalendar validation and UID mapping | Fetch authorized evidence, commit workflow decisions and synchronize event resources. |

## Consistency and recovery

- Omitting an assignment preserves it. Explicit removal increments both
  the assignment revision and session epoch. Recheck the expected revision
  on each write attempt. Personal filters can narrow access only.
- A publication retry uses the record returned by the recovery write.
  If another writer replaces the document, the conditional claim fails.
  A duplicate immutable audit must match the existing content. Only the
  generated preparation time may differ for a derived passage audit.
- Rank a search once. Group passages by exact revision, load the canonical
  documents in the same order and reject incomplete lookup responses.
  Keep at most 100 revisions and two excerpts of 800 characters per
  revision. Browse windows use a point-in-time index view with replayable
  page anchors. Existing anchors cannot change on a reverse read.
- A read marker can only advance. A later version is unread again. Prune
  expired markers before applying the per-inbox capacity limit.

OpenSearch model deployment is an adapter concern. The publisher requests
at most one deployment per bootstrap pass and leaves in-progress operations
alone. It verifies inference with a 384-dimensional embedding before it
marks the model ready. A stored deployment status can outlive the process
that loaded the model.

## Verification

From `backend/`, run `cargo test --locked -p parse-command-application`.
The [dependency test](../../backend/crates/parse-command-application/tests/dependency_direction.rs)
checks the resolved production graph for forbidden adapter, transport and
runtime dependencies. Tokio remains available to async test fakes. Run the
[workspace checks](../../backend/README.md) and the [delivery check](combined-stack.md#local-delivery-check)
for changes that affect persisted state or real integrations.
