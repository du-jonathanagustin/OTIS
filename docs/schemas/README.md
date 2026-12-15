# OTIS JSON contracts

## Interface release 2.0.0

Release 2 requires a revision on station changes. Deploy the API and Watch
Desk together. A client reads `stationRevision` from each user in
`GET /api/v1/users` and sends that exact decimal string as
`expectedStationRevision` with `stationAssignment` in the PATCH. A missing
assignment leaves it unchanged. An explicit null clears it and advances
the revision. After HTTP 409, reload and review the current assignment
before making a new edit. This protects edits across removal and reassignment.
The stored revision remains a 64-bit counter. Existing data needs no migration.

The [1.0.0 catalog](https://github.com/du-jonathanagustin/OTIS/tree/0c0abfd/docs/schemas)
describes older clients.

[The catalog](catalog.json) indexes Draft 2020-12 resources, HTTP methods
and paths, configuration files, and the intake CLI. Resolve each ID from the
local `resources` table. A null HTTP input means the operation has no JSON
body. Use the operation's input and output references, including any
`#/$defs/…` fragment. A definitions file by itself does not constrain a payload.
Failures from application handlers use `httpError`. Redirects, forms and
transport-level errors are outside the JSON interface.

| Boundary | Schemas |
| --- | --- |
| IMAP and parser limits | [Intake](intake-config.schema.json), [demo fixtures](demo-catalog.schema.json) |
| Custody, publication and intake CLI | [State record](state-record.schema.json), [payloads and exports](custody.schema.json) |
| Search and deployment | [Model](search-model.schema.json), [deployment](search-deployment.schema.json), [UDS profile](uds-profile.schema.json), [versions](uds-versions.schema.json) |
| Application and identity | [Common](common.schema.json), [account](account.schema.json), [settings API](settings-api.schema.json), [settings document](settings.schema.json) |
| Watch Desk | [Messages](messages.schema.json), [briefing](briefing.schema.json), [context](watch-context.schema.json), [notifications](notifications.schema.json), [fictional mailbox notices](xnet.schema.json), [recommendations](recommendations.schema.json), [private message drafts](builder.schema.json) |
| Calendar | [Local demo sync](calendar.schema.json) |
| Local generation | [Summary and model requests](summary.schema.json) |
| Connect RPC | [Generated canonical JSON and method index](connect.schema.json), [decoded preparation](preparation.schema.json) |

Connect's `x-methods` maps RPC paths to local fragments. Proto3 defaults may
be omitted. The canonical JSON encoding uses decimal strings for 64-bit IDs.
Validate the decoded `fieldsJson` separately when supplied. Schema content
annotations do not parse embedded strings. Core parser objects and presentation
records are separate contracts.

Use semantic versioning for the catalog and new resource IDs. Patch releases
clarify the existing contract, minor releases add compatible shapes and major
releases cover breaking changes. This version is independent of the binary,
the ICD and the version field of an individual settings document. The parser
ICD and its resource IDs have separate versioning.

Run from the repository root using an isolated Python environment and Buf
on PATH for the descriptor check.

```sh
python3 -m pip install -r docs/tools/requirements-validation.txt
python3 docs/tools/validate_contracts.py
python3 docs/tools/generate_connect_schema.py --check
# Optional read checks on an isolated, automatically signed-in local demo
python3 docs/tools/validate_contracts.py --demo-port 8080
```

Regenerate the Connect schema without `--check` after changing app.v1 protobufs.
The offline suite resolves references, checks registration, verifies tracked
configuration files and runs [positive and negative cases](examples/contracts.json).
The optional live checks exercise read endpoints and may create short-lived
pagination state. Use [the delivery check](../integration/combined-stack.md#local-delivery-check)
first to exercise revision-specific reads. Application code still enforces
authorization, byte budgets, cross-field constraints and semantic checks.

## Parsed-message schemas — ICD 1.4.0

The [ICD](../ICD.md) defines semantics and contributor obligations. These Draft 2020-12 JSON Schemas define the approved wire shape:

| Entry schema | Resource ID | Document |
| --- | --- | --- |
| [message.schema.json](message.schema.json) | `urn:parse-command:icd:1.4.0:message` | Compact user-facing message |
| [passage.schema.json](passage.schema.json) | `urn:parse-command:icd:1.4.0:passage` | Lexical/vector search passage |
| [audit-event.schema.json](audit-event.schema.json) | `urn:parse-command:icd:1.4.0:audit-event` | Audit envelope with opaque evidence payload |
| [types.schema.json](types.schema.json) | `urn:parse-command:icd:1.4.0:types` | Shared type definitions |

Version 1.2 adds optional `recurrences` with `rN` fact IDs; existing activity fields
are unchanged. Source spans and parser-rule provenance remain in linked audit.
Unsupported rules/missing anchors must remain visible review, never acquire an
issue/receipt-time anchor. See the ICD recurrence section for the bounded Zulu
convention and the distinction from a full iCalendar component.

Version 1.4 adds optional MOVEREP `movements` to messages and compact movement
search projections to passages. `mN` facts keep action, affected TASKORG names,
source time and unresolved references separate from authorization command IDs.

Register all resources locally; references are URNs, not URLs to fetch. Enable `date-time` format checking in addition to structural validation. JSON parsing must reject NaN/Infinity, and the host must enforce finite vectors and the selected model dimension.

Core objects reject extra properties. Arrays can be empty; required nullable fields retain explicit nulls. Short fact IDs are scoped by message/revision. Generic parser-specific detail belongs in audit rather than arbitrary new indexed core properties.

Schema cannot establish source authority, correct profile selection, valid command routing, interval ordering, exact expiry arithmetic or cross-document consistency. The [validation tool](../tools/validate_samples.py) checks the fixture-specific invariants in addition to schema rules. Operational interpretation still requires the source definitions/SME.

Use the build dependencies in `docs/tools/requirements-validation.txt`. This is not a runtime dependency of the Rust server. Invoke from the Git folder:

```sh
python3 docs/tools/validate_samples.py --samples ../OPTASK_Messages/parsed
```

Fixtures are deliberately outside Git. See their external README for load commands; index mapping bodies are in [docs/opensearch](../opensearch/README.md).

## Generate application types

```sh
python3 docs/tools/generate_contracts.py
python3 docs/tools/generate_contracts.py --check
python3 -m unittest discover -s docs/tools
```

The generator resolves local references and writes [TypeScript wire types](../../apps/watch-desk/ui/src/gen/contracts.ts)
and [Rust adapter structs](../../backend/crates/parse-command-server/src/contracts_generated.rs).
Use `HttpOperations["POST /api/v1/summary"]["input"]` and the corresponding
`output` type at a UI boundary. The canonical Connect JSON shapes are distinct
from the protobuf runtime's presence, timestamp and bigint types. Buf and Ark
remain responsible for the actual RPC clients.

Use `"x-rust": true` on a closed object when migrating a server adapter. The
Rust generator intentionally fails on unsupported field shapes or missing
optional-field defaults. Rust parser types still come from
`backend/tools/generate_types.py`. Define behavioral ports and business rules
in the application crate. The type generators model structure. Runtime
checks still own bounds, conditional requirements, format and authorization.

For a form made of bounded text fields, `x-form` also generates a TypeScript
object containing labels, examples and limits. With `x-rust`, this emits a
`within_limits` method counting Unicode scalar values. See
[the draft schema](builder.schema.json) and [profile](../../apps/watch-desk/ui/src/components/builder-format.ts).
The private save operation accepts incomplete fields. Start with an empty ID
and revision zero. Each save returns the updated draft first, with its server
ID and new revision. A stale revision returns HTTP 409. The application
determines ownership from the authenticated account.

## Administrative drafts

In Messages, choose **New message**. Review the prefilled office, contact and
any reference taken from the selected record. Private drafts can be reopened
from the same dialog. The OTIS GENADMIN v1 profile supports one optional
reference and one optional contact. It requires acknowledgement instructions
when YES is selected. The preview orders the sets and preserves entered text.
Slashes, control characters and invalid reference dates block export.
Final review allows copying or downloading UTF-8 text. There is no mail sender.

The [synthetic reading-room example](../../backend/crates/parse-command-parser-api/tests/fixtures/genadmin.txt)
is shared by the UI and the Rust scanner. This test covers set boundaries and
order. The profile still needs review against an approved edition before
claiming standards conformance or using it for official messages.

The interface generator also exports `ConnectJsonOperations` for all Connect
method paths and `IntakeOutputs` for CLI commands. A text form's explicit
schema defaults drive a factory such as `createBuilderFields({ subject: "Meeting" })`.
Each call returns a fresh object. Defaults are applied by this factory only.
The JSON Schema validator never mutates a request.

The [typed HTTP client](../../apps/watch-desk/ui/src/components/contract-request.ts)
infers both the request and response from a route in `HttpOperations`. Use it
for static JSON paths. Dynamic paths require encoding the identifier in the
adapter. The client passes through the current session's access checks.
