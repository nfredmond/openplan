#!/bin/sh
# Parent-only r2 entry. Requires v2 admission in the new r2 private root.
set -eu
umask 077
[ "$#" -eq 2 ] || exit 2
stage=$1
seal=$2
case "$stage" in preflight|fixtures|baseline|harmless|disabled|unrelated|permission|restored|final) ;; *) exit 2 ;; esac
case "$seal" in *[!0-9a-f]*|'') exit 2 ;; esac
[ "${#seal}" -eq 64 ] || exit 2
packet=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec /usr/bin/env -i PATH=/usr/bin:/bin PYTHONDONTWRITEBYTECODE=1 \
  /usr/bin/python3 -B "$packet/controller.py" "$stage" "$seal"
