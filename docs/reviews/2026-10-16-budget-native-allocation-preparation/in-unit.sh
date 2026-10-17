#!/bin/bash
set -euo pipefail
n=/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016
exec /usr/bin/bwrap --ro-bind / / --bind "$n" "$n" \
 --ro-bind /home/nathaniel/.t3/worktrees/openplan/t3-e4106cfb /home/nathaniel/.t3/worktrees/openplan/t3-e4106cfb \
 --ro-bind /home/nathaniel/.t3/worktrees/openplan/t3-fab3cf74 /home/nathaniel/.t3/worktrees/openplan/t3-fab3cf74 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-catalog-settings-correction-20261016 /home/nathaniel/.local/state/openplan/budget-catalog-settings-correction-20261016 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-native-observe-root-decision-20261016 /home/nathaniel/.local/state/openplan/budget-native-observe-root-decision-20261016 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-observe-outer-preparation-20261016 /home/nathaniel/.local/state/openplan/budget-observe-outer-preparation-20261016 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-settings-native-capture-root-decision-20261016 /home/nathaniel/.local/state/openplan/budget-settings-native-capture-root-decision-20261016 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-native-observe-preparation-20261016 /home/nathaniel/.local/state/openplan/budget-native-observe-preparation-20261016 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-catalog-root-decision-20261016 /home/nathaniel/.local/state/openplan/budget-catalog-root-decision-20261016 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-settings-pure-root-decision-20261016 /home/nathaniel/.local/state/openplan/budget-settings-pure-root-decision-20261016 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-settings-trial02-root-decision-20261016 /home/nathaniel/.local/state/openplan/budget-settings-trial02-root-decision-20261016 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-catalog-capture-controls-20261016 /home/nathaniel/.local/state/openplan/budget-catalog-capture-controls-20261016 \
 --ro-bind /home/nathaniel/.local/state/openplan/budget-catalog-outer-transport-20261016 /home/nathaniel/.local/state/openplan/budget-catalog-outer-transport-20261016 \
 --ro-bind "$n/runtime-allocation-v1" "$n/runtime-allocation-v1" \
 --ro-bind "$n/controls.py" "$n/controls.py" \
 --ro-bind "$n/pure_runner.py" "$n/pure_runner.py" \
 --ro-bind "$n/mutations.json" "$n/mutations.json" \
 --ro-bind "$n/parent-recorder.py" "$n/parent-recorder.py" \
 --ro-bind "$n/run-allocation-window.sh" "$n/run-allocation-window.sh" \
 --ro-bind "$n/run-pure-window.sh" "$n/run-pure-window.sh" \
 --ro-bind "$n/in-unit.sh" "$n/in-unit.sh" \
 --ro-bind "$n/preserved-inputs.json" "$n/preserved-inputs.json" \
 --ro-bind "$n/implementation-preserved.json" "$n/implementation-preserved.json" \
 --ro-bind "$n/pure-request.json" "$n/pure-request.json" \
 --ro-bind "$n/pure-grant.json" "$n/pure-grant.json" \
 --ro-bind "$n/root-outer-intent.json" "$n/root-outer-intent.json" \
 --unshare-net --die-with-parent --chdir "$n" --dev-bind /dev/null /dev/null \
 /usr/bin/env -i PATH=/usr/bin:/bin HOME="$n/home" TMPDIR="$n/tmp" XDG_CACHE_HOME="$n/cache" \
 INVOCATION_ID="${INVOCATION_ID:?actual-pure-unit-invocation-required}" PYTHONDONTWRITEBYTECODE=1 \
 /usr/bin/python3 -B "$n/pure_runner.py" --pure-once
