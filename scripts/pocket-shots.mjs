#!/usr/bin/env node
/**
 * B57.64 — pocket-shots for the phone: the app beside the Pocket reference, as talyvor-suite's B57.1 does for the web.
 *
 *   node scripts/pocket-shots.mjs <item> <checks.json>
 *
 * checks.json is a list of { route, screen, dark?, account?, words?, why?, fill?, press?, scroll? }: the app's address, the reference's phone
 * screen id (design/pocket/README.md's tables, p-*, with `+<dialog>` for one of its sheets), whether to shoot it with the
 * phone set to dark, and `"words": "report"` with `why` for a screen whose words are a later item's (they are listed, not
 * failed). `fill` types into the app's fields by their labels and `press` then presses its buttons by their names, in
 * order, before the shot: a sheet the reference opens from a screen is shot the same way in the app. `scroll` names the
 * words the app's shot scrolls to, for a part of a screen below the fold. `account` (B59.11) is the workspace's type and
 * kind of money, "personal:stablecoin", for the shot and its file name; the sample's own is Business and Hybrid.
 * B57.135: `signedOut` opens the app with an empty keychain (sign-in, sign-up); `steps` is a list of ["press", name] and
 * ["fill", label, value] run in order before `fill` and `press`, where a press finds a button or a radio by its name; and
 * `launchPack` names a launch-pack screen (P1, P2) to stand beside the app in place of the Pocket one `screen` names.
 * B55.55: `answers` maps a BFF path to the body the shot's app gets for it in place of the sample's.
 * B57.67: `phoneKey` opens the app holding this phone's approval key, so Face ID's buttons show and sign.
 * B57.68: `name` tells apart two shots of one screen in their file names, as "lower" for a scroll.
 * B57.146: `newKey` opens the app with no key but one it can make, so Turn on registers it (with `answers` for its calls).
 * B61.27: `locked` opens the app on a session the door opened, so it opens on the lock.
 * B57.71: `refState` sets the reference's own state before its shot, as {"K": "1"} for every agent paused.
 * B57.185: `live` stands Pocket Live's phone (design/pocket-live) beside the app in place of the Pocket screen `screen`
 * names: its value is the script that takes Pocket Live's phone, `P`, to the view, as "await P.flow('su')" (an empty
 * string is the lock it opens on).
 * B61.78: `reduce` opens the app with the phone's Reduce Motion on, so a move that runs on the clock (which the shots
 * hold still) is drawn at its end: the tick drawn, the top line shown.
 * B61.79: a press also finds a link by its name (a list's row), and `move` moves the held clock on by that many
 * milliseconds after the presses, so a move that runs on the clock is shot part of the way through.
 * B68.52: `chatDevice` opens the app with this phone's chat device on, so a person's chat can call.
 * B57.207: `faceLocked` opens the app on the lock with Face ID on and a key whose Face ID does not pass, so the lock
 * offers "Forgot your passcode?" with Face ID and the forgot path waits on its Face ID step.
 * B57.271: `gap` measures a row against what comes under it, as {"row": "Pay", "min": 12}: the row is the one holding
 * the button or link so named, and the bottom of its lowest line of words must be at least `min` above the top of the
 * next thing drawn under it (a card, or a line of words). The round buttons' words can wrap to two lines, and a row
 * given a fixed height lets them run into the card under it.
 * POCKET_SHOTS_APP_ONLY=1 (B57.271, for CI, which has no reference) shoots the app alone and skips the words check;
 * the layout and gap checks still run.
 *
 * It exports the app for the web once (npx expo export --platform web) with the sample session in the keychain
 * (metro.config.js, POCKET_SHOTS=1), serves it, answers every BFF request from scripts/pocket/sample.mjs, and shoots
 * each check at 390x844 with the reference beside it, into docs/pr-screenshots/<item>/<screen>[-dark]-390.png (app
 * left, reference right). Then the checks, each of which fails the run:
 *   · the words check: every heading, button, tab, chip and label on the reference screen is on the app's;
 *   · the layout check: no sideways scroll, no text past its box.
 * The press check is jest's: src/testing/press-everything.tsx.
 *
 * The reference folder is POCKET_REFERENCE, default ~/talyvor-queue/design/pocket; the launch pack's is
 * LAUNCH_PACK_REFERENCE, default ~/talyvor-queue/design/launch-pack/design; Pocket Live's is POCKET_LIVE_REFERENCE,
 * default ~/talyvor-queue/design/pocket-live.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'

import { SAMPLE_NOW, SAMPLE_TIME_ZONE, sampleBodyFor } from './pocket/sample.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = join(REPO, '.pocket-shots')
const BFF = 'https://bff.pocket-shots.invalid'
const REFERENCE = resolve(process.env.POCKET_REFERENCE || join(homedir(), 'talyvor-queue/design/pocket'))
const LIVE = resolve(process.env.POCKET_LIVE_REFERENCE || join(homedir(), 'talyvor-queue/design/pocket-live'))
const APP_ONLY = process.env.POCKET_SHOTS_APP_ONLY === '1'
const LAUNCH_PACK = resolve(process.env.LAUNCH_PACK_REFERENCE || join(homedir(), 'talyvor-queue/design/launch-pack/design'))
// B68.72: POCKET_SHOTS_WIDTH shoots the app narrower, as 360 for the smallest phone; the default is 390.
const SIZE = { width: Number(process.env.POCKET_SHOTS_WIDTH) || 390, height: 844 }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf', '.ico': 'image/x-icon' }

const [item, checksArg] = process.argv.slice(2)
if (!item || !checksArg || !/^[\w.-]+$/.test(item)) {
  console.error('usage: node scripts/pocket-shots.mjs <item> <checks.json>')
  process.exit(2)
}
const checks = JSON.parse(await readFile(resolve(checksArg), 'utf8'))
if (!APP_ONLY && !existsSync(join(REFERENCE, 'index.html'))) {
  console.error(`no Pocket reference at ${REFERENCE}: set POCKET_REFERENCE`)
  process.exit(2)
}

console.log('exporting the app for the web…')
const exported = spawnSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', DIST, '--clear'], {
  cwd: REPO,
  stdio: 'inherit',
  env: { ...process.env, POCKET_SHOTS: '1', EXPO_PUBLIC_BFF_URL: BFF },
})
if (exported.status !== 0) process.exit(exported.status ?? 1)

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  let file = join(DIST, path)
  if (!file.startsWith(DIST) || !extname(file) || !existsSync(file)) file = existsSync(join(DIST, `${path}.html`)) ? join(DIST, `${path}.html`) : join(DIST, 'index.html')
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' })
  res.end(await readFile(file))
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const BASE = `http://127.0.0.1:${server.address().port}`

const OUT = join(REPO, 'docs/pr-screenshots', item)
await mkdir(OUT, { recursive: true })
// The app's origin is the local server and the BFF's is another: web security off, so no CORS preflight is in the way.
const browser = await chromium.launch({ args: ['--disable-web-security'] })
const failures = []
const unanswered = new Set()

/** Every heading, button, tab, chip and label showing under `root`. Self-contained: it runs in the page. */
function wordsOf(root) {
  const KINDS = [
    ['heading', 'h1, h2, h3, h4, [role="heading"]'],
    ['button', 'button, [role="button"]'],
    ['tab', '[role="tab"], .tabs a'],
    ['chip', '.chip, .status'],
    ['label', 'label, .eyebrow'],
  ]
  const out = []
  const seen = new Set()
  for (const [kind, sel] of KINDS)
    for (const el of root.querySelectorAll(sel)) {
      if (el.closest('[hidden], [aria-hidden="true"]') || !el.checkVisibility()) continue
      const text = ((el.getAttribute('aria-label') || '').trim() || el.textContent || '').replace(/\s+/g, ' ').trim()
      if (!text || seen.has(text)) continue
      seen.add(text)
      out.push({ kind, text })
    }
  return out
}

/** Every word a person can read or a screen reader can say on the page. Self-contained: it runs in the page. */
function haystackOf(root) {
  const texts = []
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement?.closest('script, style, [aria-hidden="true"]')) texts.push(n.nodeValue || '')
  const names = [...root.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'))
  return [texts.join(''), texts.join(' '), names.join(' ')].join('\n')
}

/** Problems a person would see at 390: sideways scroll, text past its box. Self-contained: it runs in the page. */
function layoutProblems() {
  const out = []
  const root = document.documentElement
  if (root.scrollWidth > root.clientWidth + 1) out.push(`the page scrolls sideways: ${root.scrollWidth}px wide in a ${root.clientWidth}px window`)
  for (const el of document.body.querySelectorAll('*')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && (n.nodeValue || '').trim())) continue
    if (el.clientWidth <= 1 || getComputedStyle(el).display === 'inline') continue
    if (el.scrollWidth > el.clientWidth + 1) out.push(`“${el.textContent.trim().slice(0, 60)}” runs past its box`)
  }
  return out
}

/** B57.271: how far the lowest line of words in `row`'s row sits above the next thing drawn under the row, or why it
 * cannot be measured. Self-contained: it runs in the page. */
function gapOf({ row }) {
  const named = [...document.querySelectorAll('button, a, [role="button"], [role="link"]')].find((el) => el.getAttribute('aria-label') === row && el.checkVisibility())
  if (!named) return { problem: `no button or link “${row}” to find its row by` }
  const box = named.parentElement
  // The words' own boxes, line by line: a label that wraps or runs past its row is measured where it is drawn.
  let words = -Infinity
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!(n.nodeValue || '').trim()) continue
    const range = document.createRange()
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) words = Math.max(words, r.bottom)
  }
  if (words === -Infinity) return { problem: `the row of “${row}” has no words` }
  const top = box.getBoundingClientRect().top
  const painted = (el) => {
    const s = getComputedStyle(el)
    return (el.textContent || '').trim() || s.backgroundColor !== 'rgba(0, 0, 0, 0)' || (s.boxShadow && s.boxShadow !== 'none') || s.borderTopWidth !== '0px'
  }
  // The first thing after the row in the page's order, below the row's top, that draws something.
  const all = [...document.body.querySelectorAll('*')]
  const after = all.slice(all.indexOf(box) + 1).filter((el) => !box.contains(el))
  const next = after.find((el) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && r.top >= top && el.checkVisibility() && painted(el)
  })
  if (!next) return { problem: `nothing is drawn under the row of “${row}”` }
  return { gap: next.getBoundingClientRect().top - words, next: (next.innerText || next.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40) }
}

/** Words compared as a person reads them; an LXC figure beside a dollar one is the small print, so only dollars must match. */
function normalise(s) {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\(?\s*[−-]?[\d,.]+\s*LXC\s*\)?/g, (m) => (/\d/.test(m) ? ' ' : m))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

async function reference(c) {
  if (c.launchPack) return launchPackReference(c)
  if (c.live !== undefined) return liveReference(c)
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  await page.goto('file://' + join(REFERENCE, 'index.html'))
  await page.waitForFunction(() => window.__proto)
  await page.evaluate((s) => window.__proto.open(s), c.screen)
  if ((await page.evaluate(() => window.__proto.current())) !== c.screen) throw new Error(`the reference has no screen ${c.screen}`)
  if (c.refState) await page.evaluate((o) => window.__proto.setState(o), c.refState)
  if (c.dark) await page.evaluate(() => document.querySelectorAll('#proto .phold .pk').forEach((el) => el.classList.replace('pk-light', 'pk-dark') || el.classList.add('pk-dark')))
  await page.waitForTimeout(300)
  const hold = page.locator('#proto .phold > *').first()
  const words = await page.evaluate(`(${wordsOf})(document.querySelector('#proto .phold'))`)
  const png = await hold.screenshot()
  await page.close()
  return { words, png }
}

/** A Pocket Live phone view (B57.185): its phone, taken there by the check's script, and its words. */
async function liveReference(c) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  await page.goto('file://' + join(LIVE, 'index.html'))
  await page.waitForFunction(() => window.__pocket)
  await page.evaluate(
    async ({ script, dark }) => {
      const P = await window.__pocket.resetPhone()
      if (dark) P.setTheme('dark')
      await new Function('P', `return (async () => { ${script} })()`)(P)
    },
    { script: c.live, dark: !!c.dark },
  )
  await page.waitForTimeout(800)
  const words = await page.evaluate(`(${wordsOf})(document.querySelector('#ph'))`)
  const png = await page.locator('#ph').screenshot()
  await page.close()
  return { words, png }
}

/** A launch-pack screen (index.html's figure #P1 and so on): its phone artboard and its words. */
async function launchPackReference(c) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  await page.goto('file://' + join(LAUNCH_PACK, 'index.html'))
  const board = page.locator(`#${c.launchPack} > .ab`)
  if (!(await board.count())) throw new Error(`the launch pack has no screen ${c.launchPack}`)
  await page.waitForTimeout(300)
  const words = await board.evaluate((el, f) => new Function(`return (${f})`)()(el), wordsOf.toString())
  const png = await board.screenshot()
  await page.close()
  return { words, png }
}

async function app(c) {
  const ctx = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 2, timezoneId: SAMPLE_TIME_ZONE, colorScheme: c.dark ? 'dark' : 'light', reducedMotion: c.reduce ? 'reduce' : 'no-preference' })
  // The keychain shim reads this before the app starts: an empty keychain, so the app opens signed out.
  if (c.signedOut) await ctx.addInitScript(() => (globalThis.__POCKET_SHOTS_SIGNED_OUT = true))
  if (c.phoneKey) await ctx.addInitScript(() => (globalThis.__POCKET_SHOTS_PHONE_KEY = true))
  if (c.newKey) await ctx.addInitScript(() => (globalThis.__POCKET_SHOTS_NEW_KEY = true))
  if (c.locked) await ctx.addInitScript(() => (globalThis.__POCKET_SHOTS_LOCKED = true))
  if (c.chatDevice) await ctx.addInitScript(() => (globalThis.__POCKET_SHOTS_CHAT_DEVICE = true))
  if (c.faceLocked) await ctx.addInitScript(() => (globalThis.__POCKET_SHOTS_LOCKED = globalThis.__POCKET_SHOTS_FACE_LOCKED = true))
  const page = await ctx.newPage()
  await page.clock.setFixedTime(new Date(SAMPLE_NOW))
  await page.route(`${BFF}/**`, (route) => {
    const url = new URL(route.request().url())
    const [account_type, money_kind] = (c.account ?? '').split(':')
    const body = url.pathname === '/api/workspace/account' && c.account ? { account_type, money_kind } : (c.answers?.[url.pathname] ?? sampleBodyFor(url.pathname))
    if (body === undefined) unanswered.add(`${route.request().method()} ${url.pathname}${url.search}`)
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? {}) })
  })
  await page.goto(BASE + c.route)
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)
  const press = async (name) => {
    await page.getByRole('button', { name, exact: true }).or(page.getByRole('radio', { name, exact: true })).or(page.getByRole('link', { name, exact: true })).click()
    await page.waitForTimeout(500)
  }
  for (const [what, name, value] of c.steps ?? []) {
    if (what === 'press') await press(name)
    else await page.getByLabel(name, { exact: true }).fill(value)
  }
  for (const [label, value] of Object.entries(c.fill ?? {})) await page.getByLabel(label, { exact: true }).fill(value)
  for (const name of c.press ?? []) await press(name)
  if (c.move !== undefined) {
    // The move sets off once its screen is drawn, at the held time; then the clock moves on.
    await page.waitForTimeout(1000)
    await page.clock.setFixedTime(new Date(new Date(SAMPLE_NOW).getTime() + c.move))
    await page.waitForTimeout(200)
  }
  if (c.scroll) await page.getByText(c.scroll, { exact: true }).first().scrollIntoViewIfNeeded()
  return { ctx, page }
}

async function sideBySide(appPng, refPng, file, caption) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
  const img = (b, w) => `<img style="display:block;width:${w}px" src="data:image/png;base64,${b.toString('base64')}">`
  await page.setContent(
    `<body style="margin:0;background:#888;font:14px sans-serif"><div style="display:flex;gap:24px;align-items:flex-start;padding:16px;width:max-content">` +
      `<figure style="margin:0">${img(appPng, SIZE.width)}<figcaption>The app at ${SIZE.width}x844</figcaption></figure>` +
      `<figure style="margin:0">${img(refPng, SIZE.width)}<figcaption>${caption}</figcaption></figure></div></body>`,
  )
  await page.locator('body > div').screenshot({ path: file })
  await page.close()
}

for (const c of checks) {
  const label = `${c.launchPack ?? c.screen}${c.account ? `-${c.account.replace(':', '-')}` : ''}${c.name ? `-${c.name}` : ''}${c.dark ? '-dark' : ''}`
  console.log(`\n${label} — the app at ${c.route}`)
  const ref = APP_ONLY ? null : await reference(c)
  const { ctx, page } = await app(c)
  const file = join(OUT, `${label}-${SIZE.width}.png`)
  if (ref) await sideBySide(await page.screenshot(), ref.png, file, c.launchPack ? `Launch pack ${c.launchPack}` : c.live !== undefined ? 'Pocket Live' : 'Pocket reference')
  else await page.screenshot({ path: file })
  console.log(`  wrote ${file.slice(REPO.length + 1)}`)
  if (ref) {
    const hay = normalise(await page.evaluate(`(${haystackOf})(document.body)`))
    const missing = ref.words.filter((w) => !hay.includes(normalise(w.text))).map((w) => `${w.kind} “${w.text}”`)
    if (c.words === 'report') {
      if (missing.length) console.log(`  words not on the app yet (${c.why}):\n${missing.map((m) => `    · ${m}`).join('\n')}`)
    } else for (const m of missing) failures.push(`${label}: missing ${m}`)
  }
  for (const p of await page.evaluate(`(${layoutProblems})()`)) failures.push(`${label}: ${p}`)
  if (c.gap) {
    const g = await page.evaluate(`(${gapOf})(${JSON.stringify(c.gap)})`)
    if (g.problem) failures.push(`${label}: ${g.problem}`)
    else {
      console.log(`  the words under “${c.gap.row}” end ${g.gap.toFixed(1)} above “${g.next}”`)
      if (g.gap < c.gap.min) failures.push(`${label}: the words under “${c.gap.row}” end ${g.gap.toFixed(1)} above “${g.next}”, under ${c.gap.min}`)
    }
  }
  await ctx.close()
}

await browser.close()
server.close()
if (unanswered.size) console.log(`\nthe sample had no answer for (404): ${[...unanswered].join(', ')}`)
if (failures.length) {
  console.log(`\n${failures.length} problem${failures.length === 1 ? '' : 's'}:\n${failures.map((f) => `  ✗ ${f}`).join('\n')}`)
  process.exit(1)
}
console.log(`\n${APP_ONLY ? 'the layout check' : 'the words check and the layout check'}${checks.some((c) => c.gap) ? ' and the gap check' : ''} pass on every screen`)
