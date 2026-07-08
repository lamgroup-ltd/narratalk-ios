/**
 * Adds the NotificationService app extension target to the iOS project (E2EE Directive
 * P0.5 native half, build 24). CNG-safe: prebuild regenerates ios/ and this plugin
 * re-adds the target every time. Sources live in plugins/nse/ (the repo is the truth,
 * ios/ is generated).
 *
 * EAS signing: the extension's provisioning is declared in app.json under
 * expo.extra.eas.build.experimental.ios.appExtensions, which makes EAS credentials
 * mint a profile for the extension bundle id alongside the app's.
 */

const { withXcodeProject, withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const TARGET_NAME = 'NotificationService';
const SOURCES = ['NotificationService.swift', 'NotificationService-Info.plist'];

/** Copy the extension sources into ios/NotificationService/ during prebuild. */
function withNseFiles(config) {
  return withDangerousMod(config, [
    'ios',
    (cfg) => {
      const srcDir = path.join(cfg.modRequest.projectRoot, 'plugins', 'nse');
      const dstDir = path.join(cfg.modRequest.platformProjectRoot, TARGET_NAME);
      fs.mkdirSync(dstDir, { recursive: true });
      for (const f of SOURCES) {
        fs.copyFileSync(path.join(srcDir, f), path.join(dstDir, f));
      }
      return cfg;
    },
  ]);
}

/** Register the app-extension target in the xcodeproj. */
function withNseTarget(config) {
  return withXcodeProject(config, (cfg) => {
    const proj = cfg.modResults;
    const appBundleId = cfg.ios?.bundleIdentifier ?? 'com.narranetwork.narratalk';
    const nseBundleId = `${appBundleId}.${TARGET_NAME}`;

    // Idempotence: prebuild --clean regenerates, but a plain prebuild may re-run us
    // over a project that already has the target.
    const existing = proj.pbxTargetByName(TARGET_NAME);
    if (existing) return cfg;

    // The xcode lib splits products/targets across groups keyed "undefined" when the
    // template lacks them; make sure the groups it touches exist (community-known quirk).
    const objects = proj.hash.project.objects;
    objects['PBXTargetDependency'] = objects['PBXTargetDependency'] || {};
    objects['PBXContainerItemProxy'] = objects['PBXContainerItemProxy'] || {};

    // Group with the extension's files, attached to the main group.
    const group = proj.addPbxGroup(SOURCES, TARGET_NAME, TARGET_NAME);
    const mainGroupId = proj.getFirstProject().firstProject.mainGroup;
    proj.addToPbxGroup(group.uuid, mainGroupId);

    // The target itself. 'app_extension' also wires the main target's dependency and
    // the Embed App Extensions copy phase.
    const target = proj.addTarget(TARGET_NAME, 'app_extension', TARGET_NAME, nseBundleId);

    // Build phases: compile the swift file; empty resources/frameworks keep Xcode happy.
    proj.addBuildPhase(['NotificationService.swift'], 'PBXSourcesBuildPhase', 'Sources', target.uuid);
    proj.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
    proj.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);

    // Build settings for the extension's configurations only (identified by product name).
    const configurations = proj.pbxXCBuildConfigurationSection();
    for (const key of Object.keys(configurations)) {
      const entry = configurations[key];
      if (typeof entry !== 'object' || !entry.buildSettings) continue;
      const bs = entry.buildSettings;
      if (bs['PRODUCT_NAME'] !== `"${TARGET_NAME}"` && bs['PRODUCT_NAME'] !== TARGET_NAME) continue;
      bs['INFOPLIST_FILE'] = `${TARGET_NAME}/NotificationService-Info.plist`;
      bs['PRODUCT_BUNDLE_IDENTIFIER'] = `"${nseBundleId}"`;
      bs['SWIFT_VERSION'] = '5.0';
      bs['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1';
      bs['TARGETED_DEVICE_FAMILY'] = '"1,2"';
      bs['MARKETING_VERSION'] = cfg.version ?? '1.0.0';
      bs['CURRENT_PROJECT_VERSION'] = cfg.ios?.buildNumber ?? '1';
      bs['GENERATE_INFOPLIST_FILE'] = 'NO';
      bs['CODE_SIGN_ENTITLEMENTS'] = '';
      delete bs['CODE_SIGN_ENTITLEMENTS'];
    }
    return cfg;
  });
}

module.exports = function withNotificationServiceExtension(config) {
  return withNseTarget(withNseFiles(config));
};
