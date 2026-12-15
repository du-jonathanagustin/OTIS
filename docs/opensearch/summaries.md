# Message summary contract

The publication ledger is the durable source of committed revisions. A single
background worker reads that ledger for opt-in backfill and processes explicitly
requested jobs even when automatic generation is off. No inference runs in
the parser or in the indexing pipeline. A model outage cannot reject a canonical
write. Replaying a publication leaves the summary untouched.

Use the existing custody index mapping. The document has kind `message_summary`,
key and source `sha256:<hex>@<revision>`, category equal to a digest of the
approved endpoint, model identifier and prompt version, and state `pending`,
`ready` or `failed`. The available timestamp controls bounded retries. The
opaque payload stores model, prompt, attempts and, on success, text,
generatedAt and truncated. The digest in the key identifies the entire
preserved UTF-8 input. No credentials or second copy of the source are stored.
A generation mismatch reads as `stale` and hides the text. Compare-and-swap
prevents late completions from overwriting replacement jobs. The static model
name must identify a version, so change it when replacing weights.

Only return summaries after the same authenticated station check and canonical
lookup as the reader. Retain these records with the associated custody data.
Any selective source purge must also delete the corresponding summary key.
Neither the canonical schema nor a generated SDK type changes.

## Operation

Set `PARSE_COMMAND_AI_ENDPOINTS` to an approved local OpenAI-compatible base
URL reachable by the server, including `/v1`. In Account & settings → AI,
save its endpoint, a versioned model name and optional approved server secret
reference. Test the connection there. Reading a summary uses
`POST /api/v1/summary` with a versioned `key`. Adding `"generate": true`
queues missing or failed work. Generation sends the original text only to
the approved endpoint, with redirects and system proxies disabled.

Set `PARSE_COMMAND_AUTO_SUMMARIES=true` before starting the server to process
the existing committed ledger and new arrivals. This is opt-in and requires
authorization to send **all** sources to that model. One worker enqueues up
to four records per iteration and processes one job at a time. Inspect the
`summary_cursor` record's order and payload total for backfill progress and
aggregate `message_summary` records by state to distinguish completion from
queueing. Three attempts, a 45-second HTTP timeout, 6,000 input bytes, 180
generated tokens and a 32 KiB response ceiling bound each job. A claimed job
becomes available again after 90 seconds following a crash. Turning off
automatic backfill leaves existing work queued.

The local CPU smoke test used llama.cpp build b13335 and Qwen2.5 0.5B
Instruct Q4_K_M over loopback. Provision approved model weights and a runtime
separately inside the deployment boundary. The server never downloads them.
The check establishes stored output and retrieval. Model quality, production
sizing and ingest-pipeline performance comparisons remain separate evaluations.
