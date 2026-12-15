# Since last watch

Open **Calendar → Since last watch**. The panel opens automatically for
unreviewed messages. A new session starts at the most recent authenticated
activity recorded for this account. The server records activity at most
once per five minutes. On the first visit it chooses the latest configured
UTC turnover, with a 24-hour fallback. A local automatic demo account starts
a new visit after 30 minutes of inactivity. Renewing a token preserves the
session boundary.

**Change** selects the session time, the latest turnover or a custom UTC time.
A session older than 42 days shows the last 42 days with a warning.
**Refresh messages** advances the upper bound. This view uses the source
issue time. The separate login briefing freezes arrivals available at sign-in.
Undated items appear separately and do not contribute to dated totals.

Each new marker refers to an unreviewed message. Follow the message link for
lifecycle and original text, or the calendar link for a resolved event. An
individual review is private and independent of notifications and formal
acknowledgements. **Mark all reviewed** requires the displayed time bounds,
filters and receipt watermark. It cannot include later arrivals. The server
rechecks the current station scope for every read and write. Reviews keep the
first review time for up to 5,000 message keys per account, evicting the oldest.

With local demo authentication and `PARSE_COMMAND_WATCHDESK_DEMO=true`, use
**Account & settings → Workspace settings → Demo** to clear your own reviews
and set your visit and current session boundary. Use the same demo routing
configuration that created the disposable intake store. Changing routing on
an existing store requires a planned migration.

This ports the watch workflow from [upstream #24](https://github.com/fleethacker/OTIS/pull/24)
to the current published availability log. The [JSON contract](../schemas/briefing.schema.json)
covers the change pages, reviews and reset operation. See also the
[calendar export and demo viewer](calendar-export.md).
