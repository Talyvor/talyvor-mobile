#!/usr/bin/env node
// B58.12 — fails when the native project `npx expo prebuild --platform <ios|android>` wrote does not pin the BFF with
// the pins app.json gives plugins/with-certificate-pins.js: every primary pin on iOS, every primary and backup pin on
// Android, whose pin-set must also expire about a year out (not in the past, not left open-ended).
// Usage: node scripts/check-pins.js ios|android
const fs = require('fs')
const path = require('path')
const plist = require('@expo/plist').default

const root = path.join(__dirname, '..')

/** app.json's options for the pins plugin: { primary, backup }. */
function options() {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  const entry = app.expo.plugins.find((p) => Array.isArray(p) && p[0] === './plugins/with-certificate-pins')
  return entry ? entry[1] : { primary: [], backup: [] }
}

/** The pins `platform` must carry: the primary pins on iOS (the backup is a server key, no fallback there), both on Android. */
function wanted(platform) {
  const { primary, backup } = options()
  return platform === 'ios' ? [...primary] : [...primary, ...backup]
}

/** Android's pin-set expiration, YYYY-MM-DD, or null. */
function androidExpiration() {
  const xml = fs.readFileSync(path.join(root, 'android/app/src/main/res/xml/network_security_config.xml'), 'utf8')
  return xml.match(/<pin-set expiration="(\d{4}-\d{2}-\d{2})">/)?.[1] ?? null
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

function check(platform, now = Date.now()) {
  const { primary, backup } = options()
  const got = generated(platform)
  const missing = wanted(platform).filter((p) => !got.includes(p))
  if (!primary.length || !backup.length) missing.push('(app.json gives no primary and backup pins)')
  if (platform === 'android') {
    const exp = androidExpiration()
    const days = exp ? (Date.parse(exp) - now) / 86_400_000 : NaN
    if (!(days > 330 && days < 400)) missing.push(`(a pin-set expiring about a year out; it expires ${exp ?? 'never'})`)
  }
  return missing
}

if (require.main === module) {
  const platform = process.argv[2]
  const missing = check(platform)
  if (missing.length) {
    console.error(`${platform}: the generated project does not pin ${missing.join(', ')}`)
    process.exit(1)
  }
  console.log(`${platform}: the BFF is pinned with ${wanted(platform).length} pins${platform === 'android' ? `, expiring ${androidExpiration()}` : ''}`)
}

module.exports = { options, wanted, generated, check }
