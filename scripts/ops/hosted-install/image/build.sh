#!/usr/bin/env bash
# Build the kit image from committed files and print its tag or immutable ID.
#   scripts/ops/hosted-install/image/build.sh [--id]
# The tag is openplan-hosted-install:<12-character commit>. A tree with changes
# under the kit or the backup worker is refused, so the tag names the bytes.
set -euo pipefail
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
cd "$repo"
changes=$(git status --porcelain -- scripts/ops/hosted-install workers/hosted-backup)
if [[ -n "$changes" ]]; then
  echo "refusing: uncommitted changes under scripts/ops/hosted-install or workers/hosted-backup" >&2
  exit 2
fi
sha=$(git rev-parse --verify HEAD)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
# Resolve once so a checkout change cannot put different bytes under this tag.
git archive "$sha" workers/hosted-backup/backup.py workers/hosted-backup/verify_capture.py \
  scripts/ops/hosted-install | tar -x -C "$stage"
rm -rf "$stage/scripts/ops/hosted-install/rehearsal"
tag="openplan-hosted-install:${sha:0:12}"
id=$(docker build --quiet -t "$tag" -f "$stage/scripts/ops/hosted-install/image/Dockerfile" "$stage")
if [[ ! "$id" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "refusing: docker build did not return a full image ID" >&2
  exit 2
fi
docker run --rm --network none "$id" python3 -c 'import sys, boto3; print(sys.version.split()[0])' >/dev/null
if [[ ${1:-} == --id ]]; then
  echo "$id"
else
  echo "$tag"
fi
