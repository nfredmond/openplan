#!/bin/bash
# SOURCE PREPARATION ONLY. Root separately admits one allocation operation.
set -euo pipefail
umask 077
exec 9<>/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock
/usr/bin/flock -n -x 9
set +e
/usr/bin/systemd-run --user --wait --pipe --unit=openplan-budget-settings-allocation-v1 \
 -p RuntimeMaxSec=300 -p MemoryMax=512M -p MemorySwapMax=0 \
 -p CPUQuota=50% -p TasksMax=64 -p UMask=0077 \
 /usr/bin/python3 -B \
 /home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/controller.py \
 --run allocate
allocation_manager_code=$?
set -e
# Keep the same exclusive FD across the one fixed raw post-show.
/usr/bin/systemctl --user show openplan-budget-settings-allocation-v1.service \
 --no-pager --property=Id,InvocationID,Result,ExecMainCode,ExecMainStatus,ActiveState,SubState,MemoryPeak,MemorySwapPeak,CPUUsageNSec,RuntimeMaxUSec,MemoryMax,MemorySwapMax,CPUQuotaPerSecUSec,TasksMax
exit "$allocation_manager_code"
