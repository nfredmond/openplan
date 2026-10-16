#!/bin/sh
# Explicit single-stage parent entry. No default runtime action or admission.
set -eu
umask 077
packet=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec /usr/bin/env -i PATH=/usr/bin:/bin PYTHONDONTWRITEBYTECODE=1 \
  /usr/bin/python3 -B "$packet/controller.py" "$@"
