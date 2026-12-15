#!/bin/sh
set -eu
umask 077
# Strip the one line ending before encoding the HTTP Basic value.
credential="$(tr -d '\r\n' < /run/calendar-users | base64 | tr -d '\n')"
test -n "$credential"
printf 'proxy_set_header Authorization "Basic %s";\n' "$credential" > /tmp/dav-auth.conf
unset credential
exec nginx -g 'daemon off;'
