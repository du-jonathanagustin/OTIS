# Application ports and adapters

Use the [application crate](../../backend/crates/parse-command-application/src/lib.rs)
for use cases that cross service boundaries. The crate owns the port traits and
domain types. Its production dependencies exclude Axum, HTTP clients, IMAP,
OpenSearch and the async runtime. The Rust compiler checks that dependency
direction independently of the network-free contract tests.

| Use case | Driving adapter | Required ports | Implementations |
| --- | --- | --- | --- |
| Poll one mailbox range | Intake service and CLI | Inbox, Custody, clock and cancellation functions | ConnectedInbox and AccountJournal |
| Generate one summary | Server worker | Source, Model | Hash-verified preserved text through App and a local chat service through Ai |
| Recommend messages | Shift page HTTP handler | Catalog | OpenSearch vector search and station-scoped canonical reads |
| Update a private draft | Authenticated draft handler | Pure revision and change rules | Server-owned ID and conditional storage write |
| Split a calendar export into event resources | Authenticated local demo HTTP handler | Pure iCalendar validation and UID mapping | Local CalDAV adapter |
| Review linked changes and plan local training | Calendar and assigned-work handlers | Pure version resolution and scheduling | Station-authorized evidence reads and a conditional workflow write |

The application decides whether to stage, reject, retry, or advance a cursor.
Adapters own credentials, protocol limits, serialization, timeouts,
OpenSearch compare-and-swap and worker scheduling. The parser host and its
existing contributor traits remain transport independent. Use the smallest
port the caller needs. Pass values or functions for simple inputs such as the
clock. Keep generated JSON objects at the adapters.

Run `cargo test --locked -p parse-command-application` from `backend/` to
exercise these rules with in-memory fakes. Test the actual adapters against
an isolated OpenSearch node and a loopback demo mailbox separately. The
older publisher, accounts, and search handlers still contain application
logic alongside their database calls.
