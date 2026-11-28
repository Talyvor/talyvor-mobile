#!/usr/bin/env node
// B58.12 — fails unless the chain the live BFF serves, as a phone builds it, carries a key matching one of app.json's
// primary pins. A phone builds the chain from the server's certificate up through the certificates the server sends to a
// root in its own store, preferring a root it trusts as soon as one signs (as Android and iOS do). Phones' stores differ,
// so this builds it once for each of Let's Encrypt's roots (a phone that trusts only that one) and once for Node's
// copy of Mozilla's store, and needs every chain that builds to carry a primary pin and the Mozilla one to build.
// Usage: node scripts/check-live-pins.js [host]   (needs the network; run by hand, not in CI)
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const tls = require('tls')
const { options } = require('./check-pins')

const pinsDir = path.join(__dirname, '..', 'plugins', 'certificate-pins')

/** The SHA-256 of a certificate's SubjectPublicKeyInfo, base64: the form a pin takes. */
const spki = (cert) => crypto.createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64')
const name = (cert) => cert.subject.match(/CN=([^\n]+)/)?.[1] ?? cert.subject

/** The chain from `leaf` through `served` to a root in `store`, trusted root first; null when none builds. */
function buildChain(leaf, served, store) {
  const chain = [leaf]
  for (let cur = leaf; chain.length < 10; ) {
    const issued = (c) => cur.checkIssued(c) && cur.verify(c.publicKey)
    const root = store.find(issued)
    if (root) return [...chain, root]
    const next = served.find((c) => !chain.includes(c) && issued(c))
    if (!next) return null
    chain.push((cur = next))
  }
  return null
}

/** For each store, the chain it builds and whether a primary pin is in it. */
function checkChain(leaf, served, stores, primary) {
  return Object.entries(stores).map(([store, roots]) => {
    const chain = buildChain(leaf, served, roots)
    const pinned = chain?.find((c) => primary.includes(spki(c)))
    return { store, chain: chain?.map(name) ?? null, pin: pinned ? `${name(pinned)} ${spki(pinned)}` : null }
  })
}

/** The certificates `host` serves, leaf first, after Node's own check of the chain and the name has passed. */
function served(host, port = 443) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host, port, servername: host }, () => {
      const certs = []
      for (let c = sock.getPeerCertificate(true); c?.raw && !certs.some((x) => x.raw.equals(c.raw)); c = c.issuerCertificate) certs.push(c)
      sock.end()
      resolve(certs.map((c) => new crypto.X509Certificate(c.raw)))
    })
    sock.on('error', reject)
  })
}

const letsEncryptRoots = () =>
  Object.fromEntries(fs.readdirSync(pinsDir).map((f) => [`only ${f.replace(/\.crt$/, '')}`, [new crypto.X509Certificate(fs.readFileSync(path.join(pinsDir, f)))]]))
const mozilla = () => tls.rootCertificates.map((pem) => new crypto.X509Certificate(pem))

if (require.main === module) {
  const host = process.argv[2] ?? 'app.talyvor.com'
  served(host).then(([leaf, ...rest]) => {
    console.log(`${host} sends (Node adds the root it trusts): ${[leaf, ...rest].map(name).join(' > ')}`)
    console.log(`its own key: ${spki(leaf)} (not pinned; it changes at every renewal)`)
    const results = checkChain(leaf, rest, { "Node's Mozilla store": mozilla(), ...letsEncryptRoots() }, options().primary)
    for (const r of results) console.log(`${r.store}: ${r.chain ? `${r.chain.join(' > ')}; pinned key: ${r.pin ?? 'NONE'}` : 'no chain builds'}`)
    const bad = results.filter((r) => r.chain && !r.pin)
    if (!results[0].chain || bad.length) {
      console.error('FAIL: the live chain carries no primary pin')
      process.exit(1)
    }
    console.log('OK: every chain that builds carries a primary pin')
  }, (e) => {
    console.error(`FAIL: ${e.message}`)
    process.exit(1)
  })
}

module.exports = { spki, buildChain, checkChain }
