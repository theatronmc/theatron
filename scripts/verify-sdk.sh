#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
release=v0.4.4
revision=def87433cb569873464cd1fc046e3f7e8304fd9d
snapshot=apps/extension-sdk

if ! git diff --quiet -- "$snapshot"; then
  echo "Stage or discard local SDK edits before comparing the snapshot." >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
git init -q "$work"
git -C "$work" fetch -q --depth=1 --no-tags https://github.com/theatronmc/extension-sdk.git "refs/tags/$release"
if [[ $(git -C "$work" rev-parse 'FETCH_HEAD^{commit}') != "$revision" ]]; then
  echo "The SDK release does not match the pinned commit." >&2
  exit 1
fi

git -C "$work" ls-tree -r "$revision" -- LICENSE apps packages specs > "$work/upstream"
tree=$(git write-tree --prefix="$snapshot/")
git ls-tree -r "$tree" > "$work/snapshot"
diff -u "$work/upstream" "$work/snapshot"
echo "Verified extension SDK $release ($revision)"
