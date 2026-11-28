// B58.12 — the phone talks to the BFF only through a certificate chain carrying one of the pinned keys, so a certificate
// authority or a company proxy the phone trusts cannot stand in for Talyvor. The pins are app.json's (this plugin's
// options), never the server's: iOS gets ATS's NSPinnedDomains, Android a network security config. A pin that fails ends
// the connection in the TLS handshake, before a byte of the request is sent.
//
// The primary pins are the keys of Let's Encrypt's roots, not the BFF's own key: the server makes a new key at every
// renewal (the July and November 2026 certificates have different keys), so a pin of today's key would refuse every phone
// at the next renewal. The backup pin is the spare key Andrei holds. iOS requires a match in both lists when both CA and
// leaf pins are given, so every pin goes in the CA list there; Android accepts any pin anywhere in the chain.
//
// Development builds against a local server are not pinned: no pins are written for an http:// BFF, a local name or an
// address, and Android's debug build keeps its own config, which allows the development server's cleartext and pins nothing.
const { withAndroidManifest, withDangerousMod, withInfoPlist } = require('expo/config-plugins')
const fs = require('fs')
const path = require('path')

/** The BFF's host when a release build pins it; null for a development server. */
function pinnedHost(url = process.env.EXPO_PUBLIC_BFF_URL ?? 'https://app.talyvor.com') {
  const u = new URL(url)
  if (u.protocol !== 'https:') return null
  if (u.hostname === 'localhost' || u.hostname.endsWith('.local') || !u.hostname.includes('.') || /^[\d.]+$|:/.test(u.hostname)) return null
  return u.hostname
}

/** Every pin, primary first; a prebuild without both a primary and a backup pin fails. */
function pinsOf(props) {
  const { primary = [], backup = [] } = props ?? {}
  if (!primary.length || !backup.length) throw new Error('with-certificate-pins: app.json must give a primary and a backup pin')
  const pins = [...primary, ...backup]
  for (const p of pins) if (Buffer.from(p, 'base64').length !== 32) throw new Error(`with-certificate-pins: ${p} is not a SHA-256 SPKI hash`)
  return pins
}

const releaseConfig = (host, pins) => `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by plugins/with-certificate-pins.js from app.json (B58.12). -->
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="false">
    <domain includeSubdomains="false">${host}</domain>
    <pin-set>
${pins.map((p) => `      <pin digest="SHA-256">${p}</pin>`).join('\n')}
    </pin-set>
  </domain-config>
</network-security-config>
`

const debugConfig = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by plugins/with-certificate-pins.js (B58.12): a debug build talks to the development server and pins nothing. -->
<network-security-config>
  <base-config cleartextTrafficPermitted="true" />
</network-security-config>
`

module.exports = (config, props) => {
  const pins = pinsOf(props)
  const host = pinnedHost()
  if (!host) return config
  config = withAndroidManifest(config, (c) => {
    c.modResults.manifest.application[0].$['android:networkSecurityConfig'] = '@xml/network_security_config'
    return c
  })
  config = withDangerousMod(config, [
    'android',
    (c) => {
      const write = (variant, xml) => {
        const dir = path.join(c.modRequest.platformProjectRoot, 'app/src', variant, 'res/xml')
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'network_security_config.xml'), xml)
      }
      write('main', releaseConfig(host, pins))
      write('debug', debugConfig)
      return c
    },
  ])
  return withInfoPlist(config, (c) => {
    c.modResults.NSAppTransportSecurity = {
      ...c.modResults.NSAppTransportSecurity,
      NSPinnedDomains: { [host]: { NSIncludesSubdomains: false, NSPinnedCAIdentities: pins.map((p) => ({ 'SPKI-SHA256-BASE64': p })) } },
    }
    return c
  })
}
module.exports.pinnedHost = pinnedHost
