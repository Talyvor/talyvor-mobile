import type { BffClient, ChatPerson } from '@talyvor/bff-client'
import { BffError } from '@talyvor/bff-client'
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library'
import jsQR from 'jsqr'

import { keysChecked, myCode, readPersonCode, scanPersonCode } from '../chat-code'

// B68.32 — my code and the scanner (CHAT-DESIGN.md section 8, screen 7). Two simulated phones, each with its own chat
// device key (real Ed25519 here, as native/mls signs and checks: its Rust tests prove Op.signCode and Op.verifyCode), and
// Lens played as B68.23 lists people and their devices. A code's fingerprint that matches the keys Lens gives, signed by
// one of them, marks the keys checked; anything else changes nothing and sends nothing.

jest.setTimeout(60_000)

const nc = jest.requireActual('crypto') as typeof import('crypto')

let mockPhone: 'maya' | 'dana' | 'eve' = 'maya'
const mockStores: Record<string, Map<string, string>> = { maya: new Map(), dana: new Map(), eve: new Map() }
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStores[mockPhone].get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStores[mockPhone].set(k, v),
  deleteItemAsync: async (k: string) => void mockStores[mockPhone].delete(k),
}))
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digest: async (_: string, data: Uint8Array) => {
    const h = (jest.requireActual('crypto') as typeof import('crypto')).createHash('sha256').update(data).digest()
    return h.buffer.slice(h.byteOffset, h.byteOffset + h.byteLength)
  },
  getRandomBytes: (n: number) => new Uint8Array(n),
}))

/** Each phone's chat device key; native/mls keeps it, here node's Ed25519 does the same signing. */
const mockDevices = Object.fromEntries((['maya', 'dana', 'eve'] as const).map((p) => [p, nc.generateKeyPairSync('ed25519')]))
const keyOf = (p: string) => mockDevices[p].publicKey.export({ format: 'jwk' }).x as string
jest.mock('../../modules/talyvor-mls', () => {
  const crypto = jest.requireActual('crypto') as typeof import('crypto')
  const str = (b: string) => Buffer.from(b, 'base64url').toString()
  return {
    __esModule: true,
    Op: jest.requireActual('../../modules/talyvor-mls').Op,
    default: {
      call: async (op: number, args: string[]): Promise<string[]> => {
        if (op === 24) {
          const message = `talyvor-chat-code-v1:${str(args[0])}:${args[1]}`
          return [crypto.sign(null, Buffer.from(message), mockDevices[mockPhone].privateKey).toString('base64url')]
        }
        if (op === 25) {
          const key = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: args[0] }, format: 'jwk' })
          const ok = crypto.verify(null, Buffer.from(`talyvor-chat-code-v1:${str(args[1])}:${args[2]}`), key, Buffer.from(args[3], 'base64url'))
          return [Buffer.from([ok ? 1 : 0]).toString('base64url')]
        }
        throw new Error(`op ${op} is not played here`)
      },
    },
  }
})

const people: Record<string, ChatPerson> = {
  maya: { id: 'cp_maya', name: 'Maya Lind', handle: 'maya', identity_checked: true },
  dana: { id: 'cp_dana', name: 'Dana Reyes', handle: 'dana', identity_checked: true },
}
/** The keys Lens lists for each person; a test may slip another in. */
let lensKeys: Record<string, string[]> = {}
const sent: string[] = []

/** Lens through the BFF, as the phone signed in as `me` reaches it. Every call is recorded. */
function lens(me: 'maya' | 'dana' | 'eve'): BffClient {
  const record = (what: string) => sent.push(`${me} ${what}`)
  return {
    chatMe: async () => (record('GET /api/chat/me'), { ...people[me], handle_changeable_at: '' }),
    chatDevices: async () => (record('GET /api/chat/devices'), lensKeys[`cp_${me}`].map((k, i) => ({ id: `cd_${me}_${i}`, signature_key: k }))),
    findChatPerson: async (handle: string) => {
      record('POST /api/chat/people/find')
      const p = Object.values(people).find((x) => x.handle === handle)
      if (!p) throw new BffError(404, 'nobody', '/api/chat/people/find')
      return p
    },
    chatPeopleDevices: async (id: string) => (record(`GET /api/chat/people/${id}/devices`), { user_id: id, version: 1, devices: lensKeys[id].map((k, i) => ({ device_id: `d${i}`, ciphersuite: 1, signature_key: k, credential: 'c' })) }),
  } as unknown as BffClient
}

/** A code for handle over keys, signed by the phone signer's device. */
async function codeSignedBy(signer: typeof mockPhone, handle: string, keys: string[]) {
  mockPhone = signer
  const client = { chatMe: async () => ({ ...people.maya, handle, handle_changeable_at: '' }), chatDevices: async () => keys.map((k) => ({ id: 'x', signature_key: k })) }
  return readPersonCode((await myCode(client as unknown as BffClient)).text)!
}

const as = (p: typeof mockPhone) => {
  mockPhone = p
  return lens(p)
}

beforeEach(() => {
  for (const s of Object.values(mockStores)) s.clear()
  for (const p of ['maya', 'dana', 'eve']) mockStores[p].set('talyvor.chat-device', `cd_${p}_0`)
  lensKeys = { cp_maya: [keyOf('maya')], cp_dana: [keyOf('dana')], cp_eve: [keyOf('eve')] }
  sent.length = 0
})

test('a code that matches the keys Lens gives marks that person’s keys as checked, and sends nothing', async () => {
  const { me, text } = await myCode(as('maya'))
  expect(me.handle).toBe('maya')
  const code = readPersonCode(text)!
  expect(code.handle).toBe('maya')

  const dana = as('dana')
  sent.length = 0
  const found = await scanPersonCode(dana, code)
  expect(found).toEqual({ kind: 'match', person: people.maya })
  expect(await keysChecked(dana, 'cp_maya')).toBe(true)
  expect(sent.every((s) => s === 'dana POST /api/chat/people/find' || s.startsWith('dana GET '))).toBe(true)

  // Maya adds a phone: the check was of the keys as they were, so it lapses until her new code is scanned.
  lensKeys.cp_maya.push(keyOf('eve'))
  expect(await keysChecked(dana, 'cp_maya')).toBe(false)
})

test('a code that doesn’t match warns and changes nothing: a key Lens slipped in, or a code another device signed', async () => {
  const { text } = await myCode(as('maya'))
  const dana = as('dana')

  // Lens lists a device Maya never had beside hers.
  lensKeys.cp_maya = [keyOf('maya'), keyOf('eve')]
  sent.length = 0
  expect(await scanPersonCode(dana, readPersonCode(text)!)).toEqual({ kind: 'mismatch', person: people.maya })
  expect([...mockStores.dana.keys()]).toEqual(['talyvor.chat-device'])
  expect(sent.filter((s) => !s.startsWith('dana GET ') && s !== 'dana POST /api/chat/people/find')).toEqual([])

  // A code for @maya over Maya's real key, signed by Eve's phone; and Eve's own code passed off as @maya's.
  lensKeys.cp_maya = [keyOf('maya')]
  const forged = await codeSignedBy('eve', 'maya', [keyOf('maya')])
  const evesKeys = await codeSignedBy('eve', 'maya', [keyOf('eve')])
  mockPhone = 'dana'
  expect((await scanPersonCode(dana, forged)).kind).toBe('mismatch')
  expect((await scanPersonCode(dana, evesKeys)).kind).toBe('mismatch')
  expect(await keysChecked(dana, 'cp_maya')).toBe(false)
})

test('a code that is not a person’s Talyvor code reads as nothing', () => {
  for (const scanned of ['https://example.com/pay?to=maya', 'talyvor-chat-code-v1:maya', 'talyvor-chat-code-v1:a:b:c', 'talyvor-chat-add-v1:eyJjIjoiIn0', ''])
    expect(readPersonCode(scanned)).toBeNull()
})

// The screen, through the app's router and the BFF's routes.

jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
// The found person's initials come from the person chat's header, which plays voice notes.
jest.mock('expo-audio', () => ({ createAudioPlayer: () => ({ play: () => undefined, pause: () => undefined, remove: () => undefined }) }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
const mockCamera = { asked: 0, granted: false, onScanned: null as null | ((e: { data: string }) => void) }
jest.mock('expo-camera', () => {
  const { useState } = jest.requireActual('react') as typeof import('react')
  return {
    useCameraPermissions: () => {
      const [p, set] = useState({ granted: mockCamera.granted, canAskAgain: true })
      return [
        p,
        async () => {
          mockCamera.asked++
          mockCamera.granted = true
          const next = { granted: true, canAskAgain: true }
          set(next)
          return next
        },
      ]
    },
    CameraView: (props: { onBarcodeScanned: (e: { data: string }) => void }) => {
      mockCamera.onScanned = props.onBarcodeScanned
      return null
    },
  }
})

const fetched: string[] = []
function serve() {
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const call = `${init.method ?? 'GET'} ${path}`
    fetched.push(call)
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/chat/me':
        return json({ ...people[mockPhone], handle_changeable_at: '' })
      case 'GET /api/chat/devices':
        return json({ version: 1, devices: lensKeys[`cp_${mockPhone}`].map((k, i) => ({ id: `cd_${mockPhone}_${i}`, signature_key: k })) })
      case 'POST /api/chat/people/find':
        return json({ people: [people[JSON.parse(String(init.body)).handle as string]] })
      case 'GET /api/chat/people/cp_maya/devices':
        return json({ user_id: 'cp_maya', version: 1, devices: lensKeys.cp_maya.map((k, i) => ({ device_id: `d${i}`, ciphersuite: 1, signature_key: k, credential: 'c' })) })
      case 'GET /api/chat/contacts':
        return json({ contacts: [people.maya], asked_me: [], asked: [], blocked: [] })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
}

function signIn(p: typeof mockPhone) {
  mockPhone = p
  mockStores[p].set('talyvor.session', JSON.stringify({ token: `session-${p}`, expires_at: '2099-01-01T00:00:00Z' }))
  mockCamera.asked = 0
  mockCamera.granted = false
  mockCamera.onScanned = null
  fetched.length = 0
  serve()
}

type Node = { type: string; props: Record<string, unknown>; children: (Node | string)[] | null }

/** Draws the QR the screen drew, as a screenshot would show it: each shape of its SVG in order, in its own fill, and the
 * app icon as a block of dark ink (the worst case for a reader), 8 pixels a module. */
function screenshot(): { data: Uint8ClampedArray; width: number; height: number } {
  const find = (n: Node | string | null): Node | undefined =>
    !n || typeof n === 'string' ? undefined : n.props.testID === 'my-qr' ? n : (n.children ?? []).map(find).find(Boolean)
  const shapes: Node[] = []
  const walk = (n: Node | string) => {
    if (typeof n === 'string') return
    if (/^RNSVG(Rect|Path|Image)$/.test(n.type)) shapes.push(n)
    for (const c of n.children ?? []) walk(c)
  }
  const qr = find(screen.toJSON() as Node)!
  const view = (qr.children![0] as Node).props
  walk(qr)
  const scale = 8
  const width = Number(view.vbWidth) * scale
  const data = new Uint8ClampedArray(width * width * 4).fill(255)
  const fill = (x: number, y: number, w: number, h: number, ink: number) => {
    for (let py = Math.round(y * scale); py < Math.round((y + h) * scale); py++)
      for (let px = Math.round(x * scale); px < Math.round((x + w) * scale); px++) {
        const i = (py * width + px) * 4
        data[i] = data[i + 1] = data[i + 2] = ink
      }
  }
  const inkOf = (n: Node) => ((n.props.fill as { payload: number }).payload >>> 0) & 255
  for (const n of shapes) {
    const p = n.props as Record<string, number>
    if (n.type === 'RNSVGRect') fill(p.x, p.y, p.width, p.height, inkOf(n))
    if (n.type === 'RNSVGImage') fill(p.x, p.y, p.width, p.height, 17)
    if (n.type === 'RNSVGPath') for (const m of String(n.props.d).matchAll(/M(\d+) (\d+)h1v1h-1z/g)) fill(Number(m[1]), Number(m[2]), 1, 1, inkOf(n))
  }
  return { data, width, height: width }
}

test('My code: the QR, the name, the handle and "Identity checked", and the QR reads back from a screenshot as this person’s code', async () => {
  signIn('maya')
  await renderRouter('./src/app', { initialUrl: '/code' })
  const card = within(await screen.findByTestId('my-code'))
  expect(card.getByText('Maya Lind')).toBeTruthy()
  expect(card.getByText('@maya')).toBeTruthy()
  expect(card.getByText('Identity checked')).toBeTruthy()
  expect(screen.getByText('People scan this to add you or to pay you. It shows your name, never your balance.')).toBeTruthy()
  for (const name of ['Share', 'Save']) expect(screen.getByRole('button', { name })).toBeTruthy()

  const shot = screenshot()
  const read = jsQR(shot.data, shot.width, shot.height)
  expect(read).not.toBeNull()
  const code = readPersonCode(read!.data)
  expect(code?.handle).toBe('maya')
  // The code from the screenshot is Maya's to anyone who scans it.
  expect(await scanPersonCode(as('dana'), code!)).toEqual({ kind: 'match', person: people.maya })
  // The camera is never asked for on My code.
  expect(mockCamera.asked).toBe(0)
})

test('Scan: the camera is asked for when Scan opens; a non-Talyvor code does nothing, a mismatch warns with no Message, a match offers Message', async () => {
  const { text } = await myCode(as('maya'))
  signIn('dana')
  await renderRouter('./src/app', { initialUrl: '/code' })
  await screen.findByTestId('my-code')
  expect(mockCamera.asked).toBe(0)
  await fireEvent.press(screen.getByRole('tab', { name: 'Scan' }))
  expect(await screen.findByText('Point at a Talyvor code')).toBeTruthy()
  expect(mockCamera.asked).toBe(1)
  expect(screen.getByTestId('scan-line')).toBeTruthy()

  // Not a Talyvor code: said, and nothing asked of Lens.
  fetched.length = 0
  await act(async () => mockCamera.onScanned!({ data: 'https://example.com/pay?to=maya' }))
  expect(within(await screen.findByTestId('scan-problem')).getByText('That isn’t a person’s Talyvor code. Nothing changed.')).toBeTruthy()
  expect(fetched).toEqual([])

  // Lens lists a key Maya never had: the sheet says so plainly, offers no Message, and nothing is kept or sent.
  lensKeys.cp_maya = [keyOf('maya'), keyOf('eve')]
  await act(async () => mockCamera.onScanned!({ data: text }))
  const warned = within(await screen.findByTestId('scan-found'))
  expect(warned.getByText('This code doesn’t match the keys Talyvor has for Maya Lind. Nothing was sent. Check with them in person before you chat.')).toBeTruthy()
  expect(warned.queryByRole('button', { name: 'Message' })).toBeNull()
  expect(fetched.filter((f) => !f.startsWith('GET ') && f !== 'POST /api/chat/people/find')).toEqual([])
  expect([...mockStores.dana.keys()].filter((k) => k.startsWith('talyvor.chat-keys'))).toEqual([])
  await fireEvent.press(warned.getByRole('button', { name: 'Not now' }))

  // Her real keys: checked, and Message waits for a press.
  lensKeys.cp_maya = [keyOf('maya')]
  await act(async () => mockCamera.onScanned!({ data: text }))
  const sheet = within(await screen.findByTestId('scan-found'))
  expect(sheet.getByText('Keys checked: this is their phone')).toBeTruthy()
  expect(sheet.getByText('Identity checked by Talyvor')).toBeTruthy()
  expect(sheet.getByRole('button', { name: 'Message' })).toBeTruthy()
  expect([...mockStores.dana.keys()].filter((k) => k.startsWith('talyvor.chat-keys'))).toEqual(['talyvor.chat-keys-checked.cp_maya'])
})

// B57.263 — Codes in Pocket (texts-light.json "ph code", the prototype's PS.code and SH.foundPerson): the title in the
// middle of the bar between the back arrow and Sandbox, Share and Save as soft buttons with the share and picture marks,
// and a scanned person's sheet with their initials beside the handle.
test('Codes in Pocket: the title bar, Share and Save with their marks, and the found person’s initials', async () => {
  const { text } = await myCode(as('maya'))
  signIn('dana')
  await renderRouter('./src/app', { initialUrl: '/code' })
  await screen.findByTestId('my-code')
  const bar = within(screen.getByTestId('codes-bar'))
  expect(bar.getByRole('header', { name: 'Codes' })).toBeTruthy()
  expect(bar.getByRole('button', { name: 'Back' })).toBeTruthy()
  expect(bar.getByTestId('icon-back', { includeHiddenElements: true })).toBeTruthy()
  expect(screen.queryByText('Back')).toBeNull()
  expect(within(screen.getByRole('button', { name: 'Share' })).getByTestId('icon-share', { includeHiddenElements: true })).toBeTruthy()
  expect(within(screen.getByRole('button', { name: 'Save' })).getByTestId('icon-image', { includeHiddenElements: true })).toBeTruthy()

  await fireEvent.press(screen.getByRole('tab', { name: 'Scan' }))
  await screen.findByText('Point at a Talyvor code')
  await act(async () => mockCamera.onScanned!({ data: text }))
  const sheet = within(await screen.findByTestId('scan-found'))
  expect(sheet.getByRole('header', { name: 'Maya Lind' })).toBeTruthy()
  expect(sheet.getByText('ML')).toBeTruthy()
  expect(sheet.getByText('@maya')).toBeTruthy()
  for (const name of ['Message', 'Not now']) expect(sheet.getByRole('button', { name })).toBeTruthy()
})
