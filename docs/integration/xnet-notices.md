# Two fictional mailboxes

The opt-in local demo from [upstream #32](https://github.com/fleethacker/OTIS/pull/32)
models two mailboxes in the same application. HIGH and LOW are fictional
labels. All test content is synthetic. No notice is sent outside the
application. Keep these settings and test accounts out of production.

## Run locally

Use a disposable [combined stack](combined-stack.md) with the same Podman
Compose provider as your other local services. Start the mail configuration
overlay when using this demo so the initializer preserves added accounts.

```sh
podman compose -f demo/docker-compose.yml -f demo/compose.xnet.yml up -d
podman compose -f demo/docker-compose.yml -f demo/compose.xnet.yml exec mailserver setup email list
```

For each missing account, use the interactive prompts to set disposable
passwords. The existing inbox remains separate.

```sh
podman compose -f demo/docker-compose.yml -f demo/compose.xnet.yml exec mailserver setup email add high@parse-command.test
podman compose -f demo/docker-compose.yml -f demo/compose.xnet.yml exec mailserver setup email add low@parse-command.test
```

Supply the corresponding `PARSE_COMMAND_IMAP_PASSWORD_HIGH` and
`PARSE_COMMAND_IMAP_PASSWORD_LOW` environment variables from a private session.
Keep passwords out of the repository, shell history and logs. Use the same
overlays for subsequent restarts. The base mailbox initializer restores its
seed account file. The application overlay selects the two test inboxes and
leaves the original inbox on disk.

```sh
podman compose -f docker-compose.yml -f compose.xnet.yml up -d --build
python3 demo/check_desks.py
```

The check uses only the Python standard library and loopback HTTP and SMTP.
Use `--smtp-port` and `--web-port` for alternate ports. The local demo
auto-role needs access to `demo-meridian`. Start without open notices for
that fictional command. Each run sends three unique reading-room messages,
verifies the selected search results, checks the five-field notice and its
priority, acknowledges it, opens both matching messages, checks history and
restores the account's original desk. Synthetic mail and notice history remain.

For a manual exercise run `python3 demo/xnet_mail.py` for a preview, then
add `--send` to deliver the fixed examples to port 1025. Add
`--include-unstated` to try a message without precedence. These fixed examples
let you test deduplication. The example calendar date is 5 November 2026 UTC.

## Behavior

Choose **Account & settings → Workspace settings → Desk network**.
The desk filters canonical searches and timelines and the ordinary
notification bell. ALL also shows messages without a desk. The selection is
a display preference. Station permissions still apply, including on direct
message links. The login briefing and watch review history retain their
existing station and time scope.

LOW and ALL show local notices for published HIGH messages with explicit
demo applicability. Opening the notification bell leaves them unread.
Acknowledgement records the signed-in account and version. Later arrivals
reopen the unread indicator. Opening the matching original on HIGH or ALL
records a copy. The notice moves to history after all waiting originals have
been opened. Unseen messages remain pending after a stale acknowledgement.
An aggregate containing inaccessible messages is withheld in full. A
multi-command copy requires visibility of all affected commands.

The server accepts the mailbox settings only for local demo authentication
and the local test transport. The two configured accounts share a custody
store, revision and fictional allowlist. Explicit `X-Demo-Command-IDs` values
must be on that list. Repeated bodies retain their original applicability.
Precedence comes from a single supported `MMHS-Primary-Precedence` header.
Missing or ambiguous values remain “not stated”. The notice contains only
the command identifier, count, highest stated precedence and first and latest
receipt times. The [schema](../schemas/xnet.schema.json) also describes the
separate acknowledgement envelope and private state.

Each filtered desk supports up to 500 projections. Limits on retained notice
state are 100 commands, 256 episodes and 2,000 members per command, and 500
acknowledgements per episode. The demo reports a capacity error if these
bounds are exceeded. Choose a fresh disposable environment for long runs.
