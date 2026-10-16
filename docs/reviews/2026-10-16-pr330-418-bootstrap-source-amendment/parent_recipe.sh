#!/bin/sh
# Future parent-only runtime entry, one explicitly admitted stage per invocation.
set -eu
umask 077
packet=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec /usr/bin/env -i PATH=/usr/bin:/bin PYTHONDONTWRITEBYTECODE=1 \
 /usr/bin/python3 -B "$packet/r2_controller.py" "$@"
