#!/bin/bash
# Prepare an isolated macOS trial. Never target a caller's existing vault.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
if [[ $# != 1 || ! -x "$1/vault-read" || ! -d "$1/VaultIntakeKit_VaultIntakeKit.bundle" ]]; then
    echo "Usage: $0 <directory containing vault-read and its Swift resource bundle>" >&2
    exit 2
fi
bin=$(cd "$1" && pwd)
dir=$(mktemp -d)
vault=$dir/SearchTrial
plugins=$vault/.obsidian/plugins
mkdir -p "$plugins" "$vault/Samples/Excluded" "$vault/Unlisted"
for name in text-extractor omnisearch; do
    bash "$here/build.sh" "$name"
    cp -R "$here/build/$name-lb" "$plugins/"
done
cp -R "$bin/vault-read" "$bin/VaultIntakeKit_VaultIntakeKit.bundle" "$plugins/text-extractor-lb/"
printf '%s\n' '{"folders":["Samples"]}' >"$plugins/text-extractor-lb/data.json"
printf '%s\n' '{"PDFIndexing":true,"hideExcluded":true,"useCache":false,"httpApiEnabled":false}' >"$plugins/omnisearch-lb/data.json"
printf '%s\n' '{"userIgnoreFilters":["Samples/Excluded/"]}' >"$vault/.obsidian/app.json"
printf '%s\n' '["text-extractor-lb","omnisearch-lb"]' >"$vault/.obsidian/community-plugins.json"

cd "$dir"
printf '%s\n' 'Nordlicht' >"$vault/Control.md"
printf '%s\n' 'Nordlicht on a native page' >native.txt
/usr/sbin/cupsfilter -m application/pdf native.txt >"$vault/Samples/Text.PDF"
printf '%s\n' 'Native first page' >first.txt
/usr/sbin/cupsfilter -m application/pdf first.txt >first.pdf
magick -size 1654x2339 xc:white -density 200 -units PixelsPerInch \
    -font /System/Library/Fonts/Supplemental/Arial.ttf -fill black -pointsize 26 \
    -gravity NorthWest -annotate +120+160 'Rechnung Nordlicht 7824\nZahlbar bis 17.01.2027\nBetrag 120 Euro' "$vault/Samples/Raster.pdf"
pdfunite first.pdf "$vault/Samples/Raster.pdf" "$vault/Samples/Mixed.pdf"
cp "$vault/Samples/Raster.pdf" "$vault/Samples/Excluded/Mock.pdf"
cp "$vault/Samples/Raster.pdf" "$vault/Unlisted/Mock.pdf"
echo "Test vault: $vault"
