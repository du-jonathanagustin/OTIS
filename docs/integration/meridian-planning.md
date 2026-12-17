# Meridian calendar and assigned work

This is a fictional local exercise for [upstream PR 29](https://github.com/fleethacker/OTIS/pull/29).
The server mounts the review, version and planning routes only under
`local_demo` with intake revision `priority-1-demo-v1` and the single authored
command `demo-meridian`. These routes stay off in OIDC deployments.
Calendar access, the reader, task reviews and decisions require access to
the linked sources. Only administrators can decide a proposed move.
The local demo login is intentionally selectable. Keep it on loopback.

The [application layer](ports-and-adapters.md) resolves explicit version
relationships and checks scheduling constraints without network access.
A single conditional write saves the task, lineage and local plan in
`priority_workflow`. New versions require a fresh review. The server rejects
stale decisions, preserves original evidence and keeps private acknowledgements
separate. No email is sent. Personnel, deadlines and availability come from
the synthetic scenario. No real personnel or automatic scheduling authority
is assumed. See the [request, response and state schemas](../schemas/planning.schema.json).

## Replay on disposable services

Use a dedicated, bootstrapped development OpenSearch instance with the OTIS
templates, model and tokenizer. The example expects loopback port 19420.
The canonical aliases are shared within a cluster. Keep this exercise out
of production and other developers' data. The example injects seven authored
MIME messages through the existing custody and parser adapters before the
server starts. No mail delivery, new container image or additional model
is needed. To exercise real SMTP and IMAP separately, use the
[delivery check](combined-stack.md#local-delivery-check).

From the repository root, with the backend build dependencies available,
run the following commands. The local intake configuration polls port 1143
for a demo mailbox. Without that optional mailbox the worker retries in the
background and the staged sources remain available.

```sh
cd backend
export PARSE_COMMAND_AUTH_MODE=local_demo
export PARSE_COMMAND_PUBLIC_URL=http://127.0.0.1:18440
export PARSE_COMMAND_LISTEN=127.0.0.1:18440
export PARSE_COMMAND_OPENSEARCH_URL=http://127.0.0.1:19420
export PARSE_COMMAND_TOKENIZER="$PWD/search/assets/tokenizer.json"
export PARSE_COMMAND_STATE_INDEX=.parse-command-meridian-exercise-1
export PARSE_COMMAND_IMAP_PASSWORD=local-exercise-only
cargo run --offline --locked -p parse-command-server --example priority_scenario -- config/priority-1/intake.json --anchor
cargo run --offline --locked -p parse-command-server --bin parse-command-server -- serve config/priority-1/intake.json
```

Publication readiness can precede visibility of the individual source revisions.
If the replay reports “Message revision is unavailable” during its initial
source checks, confirm all seven fixture documents are searchable in the
dedicated index before retrying the same stage because an incomplete fixture
cannot establish the conflict. The HTTP replay passed all 30 conflict checks after the revisions became searchable.

In a second terminal at the repository root,
run the full HTTP exercise once against fresh scenario state.

```sh
python3 backend/tools/replay_priority3.py --base-url http://127.0.0.1:18440 --demo-login --stage all
```

For interactive review, serve the existing web app on the same origin as
the API through the UI proxy. Set the server's public URL to that web
origin and use a separate internal listen port. With fresh state, run
`--stage conflict` instead of `all`. Open Assigned work from the navigation
menu, then Calendar on November 10, 2026 UTC. The original time of 09:00
changes to 10:30 and conflicts with local training. Rejecting the proposal
retains 10:45. Accepting a new proposal moves training to 11:15.

The [Watch Desk regression suite](../../apps/watch-desk/ui/tests/regression/README.md)
checks the same demo in three browser engines before cancellation.

The optional browser test uses Node with Playwright available and an
installed Chromium browser. Set `CHROMIUM_PATH` to use a system binary.
It performs both decisions and verifies reload, evidence links, time and
command selection, and the day, week and month views. Use it before manual
decisions. Its screenshots contain only the local scenario.

```sh
export PRIORITY_3_BASE_URL=http://127.0.0.1:18440
node scripts/priority-3-browser.cjs
python3 backend/tools/replay_priority3.py --base-url "$PRIORITY_3_BASE_URL" --demo-login --stage cancel
python3 backend/tools/replay_priority3.py --base-url "$PRIORITY_3_BASE_URL" --demo-login --stage verify
```

Cancellation removes the linked event from active views and retains the
local training decision. Repeat `verify` after a restart with the same
indices. Use a fresh state index for another exercise. The replay never
clears an existing workflow. For storage integration tests, point
`PARSE_COMMAND_TEST_OPENSEARCH_URL` at the same isolated instance with all
seven published sources. From `backend` run the following command.

```sh
cargo test --locked --offline -p parse-command-server --test work --test anchor --test pb4t_integration -- --ignored --test-threads=1
```
