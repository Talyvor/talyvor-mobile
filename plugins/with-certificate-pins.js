// B58.12 — the phone talks to the BFF only through a certificate chain carrying one of the pinned keys, so a certificate
// authority or a company proxy the phone trusts cannot stand in for Talyvor. The pins are app.json's (this plugin's
// options), never the server's: iOS gets ATS's NSPinnedDomains, Android a network security config. A pin that fails ends
// the connection in the TLS handshake, before a byte of the request is sent.
//
// The primary pins are the keys of Let's Encrypt's four roots, not the BFF's own key: the server makes a new key at every
// renewal (the July and November 2026 certificates have different keys), so a pin of today's key would refuse every phone
// at the next renewal. Each comes from https://letsencrypt.org/certificates/, which lists these four roots and no others
// (28 Nov 2026); the certificates are in plugins/certificate-pins/ and the tests hash them against app.json:
//   ISRG Root X1  C5+lpZ7tcVwmwQIMcRtPbsQtWLABXhQzejna0wHFr8M=  https://letsencrypt.org/certs/isrgrootx1.pem
//   ISRG Root X2  diGVwiVYbubAI3RW4hB9xU8e/CH2GnkuvVFZE8zmgzI=  https://letsencrypt.org/certs/isrg-root-x2.pem
//   Root YE       sCkq5UWXjg+7mKu9lMhhYF5bGLsy7VI/UNW3tccdR7w=  https://letsencrypt.org/certs/gen-y/root-ye.pem
//   Root YR       fk6IOKit1ild5647BH06ujSIq5XbCgqlbYl6ANhhi88=  https://letsencrypt.org/certs/gen-y/root-yr.pem
// Pinning all four means a change of Let's Encrypt chain (ECDSA to RSA, or a phone that builds to an older root through a
// cross-sign) still matches. scripts/check-live-pins.js checks the live chain against them.
//
// The backup pin is the spare key Andrei holds, a server key. It is written on Android only, where a pin matches any key
// in the chain, the server's own included. On iOS it would be no fallback at all: NSPinnedCAIdentities matches only the
// certificates above the server's, so a server key there can never match, and pairing it with NSPinnedLeafIdentities
// makes ATS demand a match in both lists (measured), which would refuse every certificate today. So iOS has no
// server-key fallback; its fallback is the other three roots.
//
// Android's pin-set expires a year after the build. An app left unupdated that long, or a pin mistake, then falls back
// to Android's normal certificate checks instead of refusing every connection.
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

/** The pins each platform carries: iOS the primary (root) pins, Android those and the backup. A prebuild without both fails. */
function pinsOf(props) {
  const { primary = [], backup = [] } = props ?? {}
  if (!primary.length || !backup.length) throw new Error('with-certificate-pins: app.json must give a primary and a backup pin')
  for (const p of [...primary, ...backup]) if (Buffer.from(p, 'base64').length !== 32) throw new Error(`with-certificate-pins: ${p} is not a SHA-256 SPKI hash`)
  return { ios: [...primary], android: [...primary, ...backup] }
}

/** The day Android stops enforcing the pins: a year after the build, as YYYY-MM-DD. */
function pinExpiration(now = new Date()) {
  const d = new Date(now)
  d.setUTCFullYear(d.getUTCFullYear() + 1)
  return d.toISOString().slice(0, 10)
}

const releaseConfig = (host, pins, expiration = pinExpiration()) => `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by plugins/with-certificate-pins.js from app.json (B58.12). -->
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="false">
    <domain includeSubdomains="false">${host}</domain>
    <pin-set expiration="${expiration}">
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
      write('main', releaseConfig(host, pins.android))
      write('debug', debugConfig)
      return c
    },
  ])
  return withInfoPlist(config, (c) => {
    c.modResults.NSAppTransportSecurity = {
      ...c.modResults.NSAppTransportSecurity,
      NSPinnedDomains: { [host]: { NSIncludesSubdomains: false, NSPinnedCAIdentities: pins.ios.map((p) => ({ 'SPKI-SHA256-BASE64': p })) } },
    }
    return c
  })
}
module.exports.pinnedHost = pinnedHost
module.exports.pinsOf = pinsOf
module.exports.pinExpiration = pinExpiration
module.exports.releaseConfig = releaseConfig
