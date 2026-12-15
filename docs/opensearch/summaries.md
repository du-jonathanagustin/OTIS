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

## CPU comparison and failure behavior

A local OpenSearch 3.9.0 trial used four concurrent synthetic reading-room
messages, a warm single-slot llama.cpp server with two CPU threads and an
8,192-token context. All samples used the same source text, prompt, model
and generation limits. Each row gives elapsed seconds from launching a burst
to each completion, in completion order.

| Observation | Four completions (s) | Completed per second |
| --- | --- | --- |
| SMTP through IMAP, all three search modes and hash-verified original | 7.56, 10.91, 12.11, 16.26 | 0.25 |
| Same burst through durable summary retrieval | 8.66, 13.36, 18.22, 23.27 | 0.17 |
| OpenSearch `ml_inference` in four concurrent ingest simulations | 3.76, 4.88, 7.31, 8.55 | 0.47 |

The last row isolates the additional processor on already available documents.
It excludes SMTP, IMAP, search embedding, indexing and reader checks. It
measures the delay an inline processor puts on the write path. The first
two rows include polling and contention. Sampled peak RSS was 589 MiB for
the model process and 1,743 MiB for OpenSearch in both trials. These are
whole-process samples at 50 ms intervals from a shared development host.
Use a representative workload and deployment hardware for capacity planning.

With the model stopped, the inline simulation returned a processor error.
The background path still delivered the next message to keyword, semantic
and hybrid search and verified its original text in 5.75 s. The job reached
`failed` after the retry budget. Once the model restarted, explicit retry
stored a result for the same revision. This independence and the durable retry
record are the reasons for keeping generation on the background path.

For a local repeat, run four [delivery checks](../integration/combined-stack.md#local-delivery-check)
concurrently and poll each returned key until its summary is ready. On an
isolated test cluster, replay the four identical bodies using the
[ingest processor](https://docs.opensearch.org/latest/ingest-pipelines/processors/ml-inference/)
and the same approved local model, using `_ingest/pipeline/_simulate`.
Stop only the test model for the failure case. Never test outages on live
mail or change shared connector policy for a benchmark.
