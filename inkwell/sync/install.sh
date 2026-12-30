#!/bin/sh
# sh install.sh device.pub
set -eu
cd "$(dirname "$0")"
key=$(awk 'NR==1 && $1=="ssh-ed25519" && $2 ~ /^[a-zA-Z0-9+\/=]+$/ {print $1" "$2}' "$1")
test -n "$key"
ssh-keygen -lf "$1" >/dev/null
if ! id inkwellsync >/dev/null 2>&1; then
    useradd --system --user-group --home-dir /opt/inkwellsync --no-create-home --shell /bin/sh inkwellsync
fi
test "$(getent passwd inkwellsync | cut -d: -f6)" = /opt/inkwellsync
install -d -m 755 -o root -g root /opt/inkwellsync /opt/inkwellsync/.ssh
install -d -m 700 -o inkwellsync -g inkwellsync /var/lib/inkwellsync
install -m 644 server.py /opt/inkwellsync/server.py
auth=/opt/inkwellsync/.ssh/authorized_keys
touch "$auth"
chmod 644 "$auth"
line='restrict,command="/usr/bin/python3 -I /opt/inkwellsync/server.py" '"$key"
grep -Fxq "$line" "$auth" || printf '%s\n' "$line" >> "$auth"
