#!/usr/bin/env node
// B58.12 — fails when the native project `npx expo prebuild --platform <ios|android>` wrote does not pin the BFF with
// every primary and backup pin app.json gives plugins/with-certificate-pins.js.
// Usage: node scripts/check-pins.js ios|android
const fs = require('fs')
const path = require('path')
const plist = require('@expo/plist').default

const root = path.join(__dirname, '..')

/** app.json's pins, primary then backup. */
function wanted() {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  const entry = app.expo.plugins.find((p) => Array.isArray(p) && p[0] === './plugins/with-certificate-pins')
  return entry ? [...entry[1].primary, ...entry[1].backup] : []
}

/** The pins the generated project carries for `host`. */
function generated(platform, host = 'app.talyvor.com') {
  if (platform === 'ios') {
    const ios = path.join(root, 'ios')
    // The app's own target is named for its .xcodeproj; the widget's target has an Info.plist too.
    const app = fs.readdirSync(ios).find((d) => d.endsWith('.xcodeproj')).replace(/\.xcodeproj$/, '')
    const ats = plist.parse(fs.readFileSync(path.join(ios, app, 'Info.plist'), 'utf8')).NSAppTransportSecurity ?? {}
    return (ats.NSPinnedDomains?.[host]?.NSPinnedCAIdentities ?? []).map((i) => i['SPKI-SHA256-BASE64'])
  }
  const main = path.join(root, 'android/app/src/main')
  if (!fs.readFileSync(path.join(main, 'AndroidManifest.xml'), 'utf8').includes('android:networkSecurityConfig="@xml/network_security_config"')) return []
  const xml = fs.readFileSync(path.join(main, 'res/xml/network_security_config.xml'), 'utf8')
  const domain = xml.match(/<domain-config[^>]*>([\s\S]*?)<\/domain-config>/)?.[1] ?? ''
  if (!domain.includes(`>${host}</domain>`)) return []
  return [...domain.matchAll(/<pin digest="SHA-256">([^<]+)<\/pin>/g)].map((m) => m[1])
}

function check(platform) {
  const want = wanted()
  const got = generated(platform)
  const missing = want.filter((p) => !got.includes(p))
  if (want.length < 2) missing.push('(app.json gives no primary and backup pins)')
  return missing
}

if (require.main === module) {
  const platform = process.argv[2]
  const missing = check(platform)
  if (missing.length) {
    console.error(`${platform}: the generated project does not pin ${missing.join(', ')}`)
    process.exit(1)
  }
  console.log(`${platform}: the BFF is pinned with ${wanted().length} pins`)
}

module.exports = { wanted, generated, check }
