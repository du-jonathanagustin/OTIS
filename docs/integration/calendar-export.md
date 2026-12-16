# Calendar export and disposable CalDAV sync

Choose **Export calendar** on the Calendar page. The panel starts with the
current date and selected ships. Choose an inclusive UTC range of up to 42
days, then review the event count and preview. Event type and ship filters
apply to this export. Calendar search terms do not filter the export.
Review the preview even if the calendar itself shows fewer events. Narrow
the range if the source reports partial results.

**Download .ics** works offline. Import the file in a calendar application
that accepts iCalendar, including Outlook. Each event includes a stable UID
derived from its message revision and event ID, the source title and a link
back to OTIS. Both the download and demo sync link to the source record
with a fixed return path of `/calendar`. The link omits the calendar page's
query parameters. Links within OTIS still restore your view and search.
Treat the exported file as a copy of source information.
Untimed items are counted and excluded. A point appears as a 30-minute
calendar block. Intervals keep their supplied endpoints. Recurrences are
individual occurrences in the requested window.

## Optional local demo

Only use synthetic data. The [Compose overlay](../../compose.calendar.yml)
places a disposable Radicale calendar on a private network with the server.
Radicale publishes no host ports. It uses the shared demo account and local HTTP.
No production Outlook connection, email delivery or invitation service is
involved. Prepare the pinned images before disconnecting.

From the repository root, with the usual local demo mail service available,
create a private directory for the demo credentials once.

```sh
export OTIS_CALENDAR_DIR="$HOME/.local/share/otis/demo-calendar"
python3 demo/calendar/setup.py "$OTIS_CALENDAR_DIR"
podman compose -f docker-compose.yml -f compose.calendar.yml up -d
```

Use the same directory on subsequent runs. The setup script refuses to
overwrite it. Reuse the two Compose files when stopping the stack. The
calendar has a separate named volume.

Open the [read-only week viewer](http://127.0.0.1:8523) on the same machine.
Set `OTIS_CALENDAR_VIEWER_PORT` before starting Compose to change its port.
The viewer refreshes every three seconds and displays UTC. **Latest event**
jumps to the last event's week. Anyone on this machine can see the shared
demo calendar. The proxy accepts only GET and HEAD on a single fixed calendar
resource, adds the disposable credential internally and blocks writes. Keep
the overlay off production hosts.

After reviewing a selection, choose **Sync demo calendar**. The Rust server
accepts at most 500 distinct event IDs and 128 KiB of JSON. It validates the
export format and writes each event to a hashed resource name. Submitting the
same UID replaces that resource. Omitted events stay in the calendar. A timeout
can leave partial results, so retry the same selection. The server rejects
nested components, organizer and attendee fields, scheduling methods and
duplicate or missing UIDs.

The [HTTP contract](../schemas/calendar.schema.json) accepts only an `ics`
string. The server receives the destination and credential from its environment
and disables redirects and proxy lookup. Sync requires an explicit opt-in,
local demo authentication and the local deployment profile. A deployment
without the calendar configured returns 404. OIDC deployments hide the sync
action. Use file export to review and import on an authorized workstation.

Adapted from [upstream PR 24](https://github.com/fleethacker/OTIS/pull/24)
at `4d87446`. The port uses current scope and placement fields, preserves
the existing server and proxy body limit, and leaves the source classification
untouched.

## Local acceptance test

From a source checkout run `python3 demo/check_calendar.py` with the demo
auto-role enabled. Pass `--web-port` or `--viewer-port` for non-default
loopback ports. The standard-library test checks the viewer, verifies
that it rejects PROPFIND, creates one synthetic event, and replaces it with
the same UID. It checks the actual calendar feed after each write. The final
event remains visible in the disposable calendar. No test image is required.
