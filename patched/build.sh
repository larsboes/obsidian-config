#!/bin/bash
# Build the reviewed source tree. No fork remote or live vault is required.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
case ${1:-} in
calendar-bases)
    repo=edrickleong/obsidian-calendar-bases
    revision=eeeed208d6a05f0bb8204296e759c02de9b19b42
    tree=ae13821947ae02581acfd2495a12a136b92e767a
    ;;
dynamic-views)
    repo=churnish/dynamic-views
    revision=0bb4debc7d7973800be969ae0cc700b8b2db8c74
    tree=a306aeef0b966c7646839977e09723d3300076d6
    ;;
*)
    echo "Usage: $0 calendar-bases|dynamic-views" >&2
    exit 2
    ;;
esac
name=$1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git clone -q --depth 1 --revision="$revision" "https://github.com/$repo.git" "$tmp/source"
cd "$tmp/source"
# Zero-context patches keep empty context lines out of the stored diff.
# The pinned input commit and output tree must both match exactly.
git apply --index --unidiff-zero "$here/$name.patch"
if [[ $(git write-tree) != "$tree" ]]; then
    echo "$name: patched source differs from the reviewed tree" >&2
    exit 1
fi
cmp LICENSE "$here/$name.LICENSE"
jq -e --arg id "$name-lb" '.id == $id' manifest.json >/dev/null

case "$name" in
calendar-bases)
    bun install --frozen-lockfile
    bun run build
    ;;
dynamic-views)
    npm ci --no-audit --no-fund
    npm run build
    # The style tests load the compiled stylesheet.
    npm test
    ;;
esac

out="$here/build/$name-lb"
mkdir -p "$out"
cp main.js manifest.json styles.css LICENSE "$out/"
echo "Built $tree in $out"
