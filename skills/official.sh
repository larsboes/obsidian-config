#!/bin/bash
# Fetch the official Obsidian skills at a reviewed commit into the ignored folder skills/official/.
#
#   skills/official.sh            install the pinned version, or confirm that it is in place
#   skills/official.sh --diff     compare the pinned version with the newest upstream commit
#
# To update: read the --diff output, change `revision`, move skills/official/ to the Trash and run
# the script again. It copies Markdown only and runs nothing from upstream.
set -euo pipefail

repo=https://github.com/kepano/obsidian-skills.git
revision=43d0e1faa2c671b07264cfd5e2406d6f5745eba5
here=$(cd "$(dirname "$0")" && pwd -P)
target="$here/official"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if [[ $# -gt 1 || ($# -eq 1 && $1 != --diff) ]]; then
    echo "Usage: $0 [--diff]" >&2
    exit 2
fi

git clone -q --no-checkout "$repo" "$tmp/upstream"
if [[ ${1:-} == --diff ]]; then
    git -C "$tmp/upstream" --no-pager diff "$revision" HEAD -- plugins/obsidian/skills LICENSE
    exit
fi

git -C "$tmp/upstream" checkout -q "$revision"
skills="$tmp/upstream/plugins/obsidian/skills"
if [[ -n $(find "$skills" ! -type d ! \( -type f -name '*.md' \)) ]]; then
    echo "Upstream has files that are not Markdown. Review them first." >&2
    exit 1
fi
cp "$tmp/upstream/LICENSE" "$skills/LICENSE"

if [[ ! -e $target ]]; then
    cp -R "$skills" "$target"
    echo "Installed the official skills at $revision"
elif diff -r "$skills" "$target"; then
    echo "The official skills are at $revision"
else
    echo "$target differs from $revision (see above). Move it to the Trash, then run this again." >&2
    exit 1
fi
