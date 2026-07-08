#!/usr/bin/env bash
# Vendors the shared @narratalk packages into ./vendor for the standalone mobile build.
#
# Why this exists: narratalk-mobile is intentionally EXCLUDED from the pnpm workspace (it needs a
# flat node_modules for CocoaPods/Gradle, see pnpm-workspace.yaml). Because of that, `eas build`
# uploads ONLY apps/narratalk-mobile, with no monorepo root on the build server. Resolving the
# shared packages from ../../packages works locally and for OTA (bundled on this machine) but FAILS
# the EAS native build (build 18 failed exactly this way, 2026-06-14: "Bundle JavaScript" phase).
#
# So the shared code is mirrored into ./vendor and metro.config.js resolves @narratalk/* from there.
# The monorepo packages/* stay the single source of truth; ./vendor is a generated mirror.
# Run this before every native build or OTA. (metro.config.js is NOT in the expo fingerprint, and
# neither is ./vendor's content path, so this does not change OTA runtime continuity.)
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
MONO="$(cd "$HERE/../.." && pwd)"

for pkg in narratalk-domain narratalk-i18n narralanguage-edge; do
  src="$MONO/packages/$pkg"
  dst="$HERE/vendor/$pkg"
  if [ ! -d "$src/src" ]; then
    echo "sync-shared: source package missing: $src/src" >&2
    exit 1
  fi
  rm -rf "$dst"
  mkdir -p "$dst"
  cp -R "$src/src" "$dst/src"
  cp "$src/package.json" "$dst/package.json"
  echo "synced $pkg -> vendor/$pkg"
done
echo "sync-shared: done"
