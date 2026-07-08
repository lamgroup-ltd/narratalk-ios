// Metro config for the STANDALONE mobile app.
//
// narratalk-mobile is intentionally excluded from the pnpm workspace (it needs a flat node_modules
// for CocoaPods/Gradle, see pnpm-workspace.yaml), and `eas build` uploads ONLY this directory with
// no monorepo root on the build server. So the shared @narratalk code is VENDORED into ./vendor
// (mirrored from packages/* by scripts/sync-shared.sh) and resolved from there. This resolves the
// same way locally, for OTA, and on the EAS native build. Pointing Metro at ../../packages instead
// works locally but FAILS the EAS native build (build 18 failed exactly that way, 2026-06-14: the
// "Bundle JavaScript" phase could not resolve @narratalk/domain).
//
// Run `scripts/sync-shared.sh` before every native build or OTA to refresh ./vendor.
// metro.config.js is NOT part of the expo fingerprint, so this does not affect OTA continuity.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const config = getDefaultConfig(projectRoot);

// Resolve the shared packages from the in-app vendored mirror (present in the EAS upload), and let
// Metro transpile their TypeScript source (consumed from source, no build step).
config.watchFolders = [path.resolve(projectRoot, 'vendor')];
config.resolver.extraNodeModules = {
  '@narratalk/i18n': path.resolve(projectRoot, 'vendor/narratalk-i18n'),
  '@narratalk/domain': path.resolve(projectRoot, 'vendor/narratalk-domain'),
  '@narratalk/narralanguage-edge': path.resolve(projectRoot, 'vendor/narralanguage-edge'),
};

module.exports = config;
