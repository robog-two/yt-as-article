#!/usr/bin/env bash
# Source archive for AMO review: everything needed to rebuild the add-on, minus build output and dev-only files.
set -euo pipefail
cd "$(dirname "$0")/.."
V=$(bun -e 'console.log(require("./package.json").version)')
OUT="dist/yt-as-article-source-$V.zip"
rm -f "$OUT"
git archive --format=zip --prefix="yt-as-article-source-$V/" -o "$OUT" HEAD -- \
  $(git ls-files | grep -vE '^(dist/|\.claude/|\.playwright-mcp/|[^/]+\.png$)' | sed 's#/.*##' | sort -u)
echo "Source archive ready: $OUT (from commit $(git rev-parse --short HEAD); uncommitted changes are not included)"
