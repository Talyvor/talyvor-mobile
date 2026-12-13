// B68.53 — Share screen in a call. iOS: a broadcast upload extension (TalyvorScreenShare, plugins/screen-share) that the
// phone's own broadcast hands the screen to; it passes frames to the app over a socket in the app group expo-widgets
// already gives the app, and LiveKit reads them there (RTCAppGroupIdentifier) and opens this extension's start
// (RTCScreenSharingExtension). The target is added with expo-widgets' own Xcode helpers, as its widget's is.
// Android needs no files: LiveKit's media projection service, switched on in app.json, with its permission.
const fs = require('fs')
const path = require('path')
const plist = require('@expo/plist').default
const { withDangerousMod, withInfoPlist, withXcodeProject } = require('expo/config-plugins')
const withTargetXcodeProject = require('expo-widgets/plugin/build/ios/xcode/withTargetXcodeProject').default
const withEasConfig = require('expo-widgets/plugin/build/ios/withEasConfig').default
const withAppGroupEntitlements = require('expo-widgets/plugin/build/ios/withAppGroupEntitlements').default

const TARGET = 'TalyvorScreenShare'
const FILES = ['SampleHandler.swift', 'FrameUploader.swift']

module.exports = (config) => {
  const bundle = config.ios?.bundleIdentifier
  if (!bundle) throw new Error('with-screen-share: app.json needs ios.bundleIdentifier')
  const group = `group.${bundle}`
  const extension = `${bundle}.${TARGET}`
  config = withInfoPlist(config, (c) => {
    c.modResults.RTCAppGroupIdentifier = group
    c.modResults.RTCScreenSharingExtension = extension
    return c
  })
  config = withAppGroupEntitlements(config, { groupIdentifier: group })
  config = withEasConfig(config, { targetName: TARGET, bundleIdentifier: extension, groupIdentifier: group })
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, TARGET)
      fs.mkdirSync(dir, { recursive: true })
      for (const file of FILES) fs.copyFileSync(path.join(c.modRequest.projectRoot, 'plugins/screen-share', file), path.join(dir, file))
      fs.writeFileSync(
        path.join(dir, 'Info.plist'),
        plist.build({
          CFBundleDisplayName: 'Talyvor',
          RTCAppGroupIdentifier: group,
          NSExtension: {
            NSExtensionPointIdentifier: 'com.apple.broadcast-services-upload',
            NSExtensionPrincipalClass: '$(PRODUCT_MODULE_NAME).SampleHandler',
            RPBroadcastProcessMode: 'RPBroadcastProcessModeSampleBuffer',
          },
        }),
      )
      fs.writeFileSync(path.join(dir, `${TARGET}.entitlements`), plist.build({ 'com.apple.security.application-groups': [group] }))
      return c
    },
  ])
  // Named Talyvor on the phone's broadcast start, where the helper names it after the target. Xcode mods run newest
  // first, so this one, added before the target, runs after it.
  config = withXcodeProject(config, (c) => {
    const target = c.modResults.pbxTargetByName(TARGET)
    const configs = c.modResults.pbxXCConfigurationList()[target.buildConfigurationList].buildConfigurations
    for (const { value } of configs) c.modResults.pbxXCBuildConfigurationSection()[value].buildSettings.INFOPLIST_KEY_CFBundleDisplayName = 'Talyvor'
    return c
  })
  const root = config._internal?.projectRoot ?? process.cwd()
  return withTargetXcodeProject(config, {
    targetName: TARGET,
    bundleIdentifier: extension,
    deploymentTarget: config.ios?.deploymentTarget ?? '16.4',
    appleTeamId: config.ios?.appleTeamId,
    getFileUris: () => FILES.map((file) => path.join(root, 'ios', TARGET, file)),
  })
}
