import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native'

import { readAgentCode } from '../agent-connect'
import { surfaces } from '../theme'

// B68.61 — screen 10: Connect an agent, opened from a scanned agent's code. This phone's approval key is real Ed25519
// here, and Lens is played as B68.60 checks it: the read answers what the agent asks for and a challenge, and the
// connect needs this phone's signature over devicekey.Message of exactly that challenge, with the same code. A scan only
// reads; nothing is signed or sent without Face ID; Not now sends nothing.

jest.setTimeout(60_000)

const nc = jest.requireActual('crypto') as typeof import('crypto')
const mockKey = nc.generateKeyPairSync('ed25519')

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))

/** Face ID: what the key prompt said and signed, and whether the person passed it. */
const mockFace = { pass: true, signed: [] as { message: string; reason: string }[] }
jest.mock('../../modules/talyvor-keys', () => {
  const crypto = jest.requireActual('crypto') as typeof import('crypto')
  return {
    isAvailable: () => true,
    sign: async (_alias: string, message: string, reason: string) => {
      if (!mockFace.pass) throw new Error('cancelled')
      mockFace.signed.push({ message, reason })
      return crypto.sign(null, Buffer.from(message), mockKey.privateKey).toString('base64url')
    },
    deleteKey: async () => undefined,
  }
})

jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('expo-audio', () => ({ createAudioPlayer: () => ({ play: () => undefined, pause: () => undefined, remove: () => undefined }) }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
const mockCamera = { onScanned: null as null | ((e: { data: string }) => void) }
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, async () => ({ granted: true, canAskAgain: true })],
  CameraView: (props: { onBarcodeScanned: (e: { data: string }) => void }) => {
    mockCamera.onScanned = props.onBarcodeScanned
    return null
  },
}))

const CODE = 'talyvor-agent-v1:eyJuYW1lIjoiU2FnZSJ9.c2ln'
const VIEW = {
  request: 'acr_1',
  name: 'Sage',
  label: 'AI agent',
  built_by: 'Orbit Studio',
  runs_on: 'Claude',
  asks: [{ kind: 'account' }, { kind: 'card' }, { kind: 'pay', currency: 'USD', up_to_minor: 2500 }, { kind: 'read_chats' }],
  never_gets: ['balance', 'other_agents', 'face_id'],
  builder_sees: ['account_name'],
  expires_at: '2099-01-01T00:00:00Z',
  challenge: 'ch_connect_acr_1',
  allow_credentials: [],
}

const fetched: string[] = []
/** Lens's verdict on each connect it was sent: this phone's key over exactly the read's challenge, for the same code. */
const verified: boolean[] = []
let view: Record<string, unknown> = VIEW

function serve() {
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const call = `${init.method ?? 'GET'} ${path}`
    fetched.push(call)
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'POST /api/agent-connects/read':
        return JSON.parse(String(init.body)).code === CODE ? json(view) : json({ error: 'no' }, 400)
      case 'POST /api/agent-connects': {
        const { code, assertion } = JSON.parse(String(init.body)) as { code: string; assertion?: { device_id: string; challenge: string; signature: string } }
        const ok =
          code === CODE &&
          assertion?.device_id === 'dev_1' &&
          assertion.challenge === VIEW.challenge &&
          nc.verify(null, Buffer.from(`talyvor-device-v1:${VIEW.challenge}`), mockKey.publicKey, Buffer.from(assertion.signature, 'base64url'))
        verified.push(ok)
        return ok ? json({ request: 'acr_1', agent: { id: 'agt_sage', name: 'Sage' }, label: 'AI agent', built_by: 'Orbit Studio', runs_on: 'Claude', asks: VIEW.asks, rules: {} }, 201) : json({ error: 'sign it' }, 403)
      }
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
}

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-maya', expires_at: '2099-01-01T00:00:00Z' }))
  mockStore.set('talyvor.chat-device', 'cd_maya')
  mockStore.set('talyvor.device-key', 'dev_1')
  mockStore.set('talyvor.device-workspace', 'ws_1')
  mockFace.pass = true
  mockFace.signed.length = 0
  fetched.length = 0
  verified.length = 0
  view = VIEW
  mockCamera.onScanned = null
  serve()
})

async function scan(data: string) {
  await renderRouter('./src/app', { initialUrl: '/code?tab=scan' })
  await screen.findByText('Point at a Talyvor code')
  await act(async () => mockCamera.onScanned!({ data }))
}

const sent = () => fetched.filter((f) => !f.startsWith('GET ') && f !== 'POST /api/agent-connects/read')

test('the code: an agent’s is taken as scanned; anything else reads as nothing', () => {
  expect(readAgentCode(CODE)).toBe(CODE)
  for (const s of ['talyvor-agent-v1:', 'talyvor-agent-v2:abc', 'talyvor-agent-v1:' + 'a'.repeat(9000)]) expect(readAgentCode(s)).toBeNull()
})

test('the scan shows the agent, exactly what it asks for and never gets, and what its builder sees; Not now signs and sends nothing', async () => {
  await scan(CODE)
  const sheet = within(await screen.findByTestId('connect-sheet'))
  expect(sheet.getByText('Connect this agent?')).toBeTruthy()
  expect(sheet.getByText('Sage')).toBeTruthy()
  expect(sheet.getByText('AI agent')).toBeTruthy()
  expect(sheet.getByText('Built by Orbit Studio · runs on Claude')).toBeTruthy()
  const asks = within(sheet.getByTestId('connect-asks'))
  for (const t of ['Its own account, in dollars', 'Its own virtual card', 'To pay up to $25.00 on its own', 'To read the chats you add it to']) expect(asks.getByText(t)).toBeTruthy()
  expect(within(sheet.getByTestId('connect-never')).getByText(/^Your own balance, your other agents or your /)).toBeTruthy()
  expect(sheet.getByText('Orbit Studio sees your account’s name when it takes Sage’s key.')).toBeTruthy()

  await fireEvent.press(sheet.getByTestId('connect-not-now'))
  expect(screen.queryByTestId('connect-sheet')).toBeNull()
  expect(sent()).toEqual([])
  expect(mockFace.signed).toEqual([])
})

test('a read the sheet can’t show whole opens no sheet: another kind, a kind twice, or a pay ask without its amount', async () => {
  for (const asks of [
    [...VIEW.asks, { kind: 'balance' }],
    [...VIEW.asks, { kind: 'pay', currency: 'USD', up_to_minor: 999_999 }],
    [{ kind: 'account' }, { kind: 'pay', currency: 'USD' }],
  ]) {
    view = { ...VIEW, asks }
    await scan(CODE)
    expect(await screen.findByText('This agent asks for more than an agent can have. Nothing was connected.')).toBeTruthy()
    expect(screen.queryByTestId('connect-sheet')).toBeNull()
  }
})

test('nothing connects without Face ID; with it the phone signs exactly Lens’s challenge, and the agent’s card opens', async () => {
  await scan(CODE)
  const yes = within(await screen.findByTestId('connect-sheet')).getByTestId('connect-yes')

  mockFace.pass = false
  await fireEvent.press(yes)
  expect(await screen.findByText('Not connected. Nothing changed.')).toBeTruthy()
  expect(mockFace.signed).toEqual([])
  expect(sent()).toEqual([])

  mockFace.pass = true
  await fireEvent.press(yes)
  await waitFor(() => expect(screen).toHavePathname('/agent-card/agt_sage'))
  expect(mockFace.signed).toEqual([{ message: 'talyvor-device-v1:ch_connect_acr_1', reason: 'Connect Sage' }])
  expect(sent()).toEqual(['POST /api/agent-connects'])
  expect(verified).toEqual([true])
})

// B57.287 — the sheet in Pocket (chat2.js SH.connectAgent): the agent's picture is the agents mark in the reference's
// `.av.md` round tile (56 on cloud-2), since it has no face until it is connected, and who built it and what runs it is
// `.t2.sm` (ink-2 at 13).
test('B57.287 — in Pocket: the agents mark in a 56 round tile on cloud-2, and Built by in ink-2 at 13', async () => {
  const look = (el: { props: Record<string, unknown> }) => StyleSheet.flatten(el.props.style as StyleProp<TextStyle>) ?? {}
  const sheetInk = surfaces.light.sheet
  await scan(CODE)
  const sheet = within(await screen.findByTestId('connect-sheet'))
  const face = sheet.getByTestId('connect-face')
  const { width, height, borderRadius, backgroundColor } = look(face)
  expect({ width, height, borderRadius, backgroundColor }).toEqual({ width: 56, height: 56, borderRadius: 28, backgroundColor: sheetInk.cloud2 })
  expect(within(face).getAllByTestId('icon-agents', { includeHiddenElements: true })).toHaveLength(1)
  const { color, fontSize } = look(sheet.getByText('Built by Orbit Studio · runs on Claude'))
  expect({ color, fontSize }).toEqual({ color: sheetInk.ink2, fontSize: 13 })
})
