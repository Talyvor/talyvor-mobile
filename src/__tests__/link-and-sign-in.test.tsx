import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library'
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native'

import { readLinkCode, readSignInCode, signInCodeText } from '../link-and-sign-in'

// B68.59 — screen 9: Link a computer and Sign in with Talyvor, each opened from a scanned code. This phone's chat device
// key is real Ed25519 here, signing as native/mls's LINK_WEB and SIGN_IN do (its Rust tests prove each signs exactly Lens's
// message and nothing else), and Lens is played as B68.55 and B68.58 check: the approval must verify over exactly
// ChatWebLinkMessage(pairing id, the computer's key) or SignInApprovalMessage(request, site, redirect). A scan only
// reads; nothing is signed or sent without Face ID; Not now sends nothing.

jest.setTimeout(60_000)

const nc = jest.requireActual('crypto') as typeof import('crypto')
const mockDevice = nc.generateKeyPairSync('ed25519')
const phoneKey = mockDevice.publicKey

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))

const mockSigned: { op: number; args: string[] }[] = []
jest.mock('../../modules/talyvor-mls', () => {
  const crypto = jest.requireActual('crypto') as typeof import('crypto')
  const str = (b: string) => Buffer.from(b, 'base64url').toString()
  const sign = (m: string) => [crypto.sign(null, Buffer.from(m), mockDevice.privateKey).toString('base64url')]
  return {
    __esModule: true,
    Op: jest.requireActual('../../modules/talyvor-mls').Op,
    default: {
      call: async (op: number, args: string[]): Promise<string[]> => {
        mockSigned.push({ op, args })
        if (op === 30) return sign(`talyvor-chat-web-link-v1:${str(args[0])}:${args[1]}`)
        if (op === 31) return sign(`talyvor-sign-in-v1:${str(args[0])}:${str(args[1])}:${str(args[2])}`)
        throw new Error(`op ${op} is not played here`)
      },
    },
  }
})

const mockCheck = { answer: 'ok' as 'ok' | 'off' | 'gone' | 'cancelled', asked: [] as string[] }
jest.mock('../keys', () => ({
  ...jest.requireActual('../keys'),
  checkItsYou: async (reason: string) => {
    mockCheck.asked.push(reason)
    return mockCheck.answer
  },
}))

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

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url')
/** The computer's fresh key, which its code and Lens's pairing both hold. */
const webKey = b64(nc.randomBytes(32))
const linkCode = (pairingId: string, key: string) => 'talyvor-chat-link-v1:' + b64(JSON.stringify({ p: pairingId, k: key }))

const PAIRING = { pairing_id: 'cwp_Pa1r', signature_key: webKey, device: 'Mac, Safari', where: '203.0.113.7', asked_at: new Date().toISOString(), expires_at: '2099-01-01T00:00:00Z', status: 'waiting' }
const ASK = {
  request_id: 'sir_R3q',
  client_id: 'sis_S1te',
  site: 'Paperly',
  host: 'paperly.example',
  redirect_uri: 'https://paperly.example/callback',
  logo_url: '',
  device: 'Windows, Edge',
  where: '198.51.100.4',
  asked_at: new Date().toISOString(),
  expires_at: '2099-01-01T00:00:00Z',
  status: 'waiting',
  gets: { name: 'Maya Lind', checked_adult: true },
}

/** Every call the phone made, and Lens's verdict on each approval it was sent. */
const fetched: string[] = []
const verified: boolean[] = []
let ask: Record<string, unknown> = ASK
const lensChecks = (message: string, signature: string) => nc.verify(null, Buffer.from(message), phoneKey, Buffer.from(signature, 'base64url'))

function serve() {
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const call = `${init.method ?? 'GET'} ${path}`
    fetched.push(call)
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const body = () => JSON.parse(String(init.body)) as { device_id: string; signature: string }
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/chat/web-pairings/cwp_Pa1r':
        return json(PAIRING)
      case 'POST /api/chat/web-pairings/cwp_Pa1r/approve': {
        const { device_id, signature } = body()
        const ok = device_id === 'cd_maya' && lensChecks(`talyvor-chat-web-link-v1:cwp_Pa1r:${webKey}`, signature)
        verified.push(ok)
        return ok ? json({ device: { id: 'cd_web' }, version: 2 }, 201) : json({ error: 'no' }, 403)
      }
      case 'GET /api/signin/requests/sir_R3q':
        return json(ask)
      case 'POST /api/signin/requests/sir_R3q/approve': {
        const { device_id, signature } = body()
        const ok = device_id === 'cd_maya' && lensChecks('talyvor-sign-in-v1:sir_R3q:sis_S1te:https://paperly.example/callback', signature)
        verified.push(ok)
        return ok ? json({ status: 'approved' }) : json({ error: 'no' }, 403)
      }
      case 'POST /api/signin/requests/sir_R3q/refuse':
        return json({ status: 'refused' })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
}

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-maya', expires_at: '2099-01-01T00:00:00Z' }))
  mockStore.set('talyvor.chat-device', 'cd_maya')
  mockCheck.answer = 'ok'
  mockCheck.asked.length = 0
  mockSigned.length = 0
  fetched.length = 0
  verified.length = 0
  ask = ASK
  mockCamera.onScanned = null
  serve()
})

async function scan(data: string) {
  await renderRouter('./src/app', { initialUrl: '/code?tab=scan' })
  await screen.findByText('Point at a Talyvor code')
  await act(async () => mockCamera.onScanned!({ data }))
}

const sentAnything = () => fetched.filter((f) => !f.startsWith('GET '))

test('the codes: a computer’s holds its pairing and key, a sign-in’s its request; anything else reads as nothing', () => {
  expect(readLinkCode(linkCode('cwp_Pa1r', webKey))).toEqual({ pairingId: 'cwp_Pa1r', signatureKey: webKey })
  expect(readSignInCode(signInCodeText('sir_R3q'))).toBe('sir_R3q')
  for (const s of [linkCode('cwp:x', webKey), linkCode('cwp_x', 'short'), 'talyvor-chat-link-v1:!!', 'talyvor-sign-in-v1:', 'talyvor-sign-in-v1:a:b'])
    expect(readLinkCode(s) ?? readSignInCode(s)).toBeNull()
})

test('Link: the scan shows Lens’s Device, Where and Asked and sends nothing; Not now sends nothing', async () => {
  await scan(linkCode('cwp_Pa1r', webKey))
  const sheet = within(await screen.findByTestId('link-sheet'))
  expect(sheet.getByText('Link this computer?')).toBeTruthy()
  const facts = within(sheet.getByTestId('link-facts'))
  expect(facts.getByText('Mac, Safari')).toBeTruthy()
  expect(facts.getByText('203.0.113.7')).toBeTruthy()
  expect(facts.getByText('Just now')).toBeTruthy()
  for (const t of ['It can read and send your chats', 'It approves with its own passkey', 'It can’t restore your backup']) expect(sheet.getByText(t)).toBeTruthy()
  await fireEvent.press(sheet.getByText('Not now'))
  expect(screen.queryByTestId('link-sheet')).toBeNull()
  expect(sentAnything()).toEqual([])
  expect(mockSigned).toEqual([])
  expect(mockCheck.asked).toEqual([])
})

test('Link: without Face ID nothing is signed or sent; with it, the phone signs exactly this pairing and the computer’s key', async () => {
  await scan(linkCode('cwp_Pa1r', webKey))
  const yes = within(await screen.findByTestId('link-sheet')).getByTestId('link-yes')

  mockCheck.answer = 'cancelled'
  await fireEvent.press(yes)
  expect(await screen.findByText('Not linked. Nothing changed.')).toBeTruthy()
  expect(mockCheck.asked).toEqual(['Link a computer to your chats'])
  expect(mockSigned).toEqual([])
  expect(sentAnything()).toEqual([])

  mockCheck.answer = 'ok'
  await fireEvent.press(yes)
  expect(await screen.findByText('Linked. Mac, Safari can read and send your chats now.')).toBeTruthy()
  expect(mockSigned.map((s) => s.op)).toEqual([30])
  expect(sentAnything()).toEqual(['POST /api/chat/web-pairings/cwp_Pa1r/approve'])
  expect(verified).toEqual([true])
})

test('Link: a code whose key is not the one Lens holds for that pairing opens no sheet', async () => {
  await scan(linkCode('cwp_Pa1r', b64(nc.randomBytes(32))))
  expect(await screen.findByText('This code doesn’t match the computer that asked. Nothing was linked.')).toBeTruthy()
  expect(screen.queryByTestId('link-sheet')).toBeNull()
  expect(sentAnything()).toEqual([])
})

test('Sign in: the scan shows the site, the device, what it gets and never gets; without Face ID nothing is sent; with it, exactly this sign-in is signed', async () => {
  await scan(signInCodeText('sir_R3q'))
  const sheet = within(await screen.findByTestId('signin-sheet'))
  expect(sheet.getByText('Sign in to Paperly?')).toBeTruthy()
  expect(sheet.getByText('paperly.example asks to sign you in with Talyvor.')).toBeTruthy()
  const facts = within(sheet.getByTestId('signin-facts'))
  expect(facts.getByText('Windows, Edge')).toBeTruthy()
  expect(facts.getByText('198.51.100.4')).toBeTruthy()
  const gets = within(sheet.getByTestId('signin-gets'))
  expect(gets.getByText('Maya Lind')).toBeTruthy()
  expect(gets.getByText('That you are a checked adult')).toBeTruthy()
  expect(within(sheet.getByTestId('signin-never')).getByText('Your balance, your payments or your chats')).toBeTruthy()
  expect(sentAnything()).toEqual([])

  mockCheck.answer = 'cancelled'
  await fireEvent.press(sheet.getByTestId('signin-yes'))
  expect(await screen.findByText('Not signed in. Nothing was shared.')).toBeTruthy()
  expect(mockCheck.asked).toEqual(['Sign in to Paperly'])
  expect(mockSigned).toEqual([])
  expect(sentAnything()).toEqual([])

  mockCheck.answer = 'ok'
  await fireEvent.press(sheet.getByTestId('signin-yes'))
  expect(await screen.findByText('Signed in to Paperly. Go back to the computer.')).toBeTruthy()
  expect(mockSigned.map((s) => s.op)).toEqual([31])
  expect(sentAnything()).toEqual(['POST /api/signin/requests/sir_R3q/approve'])
  expect(verified).toEqual([true])
})

test('Sign in: Cancel tells the site no and signs nothing; with no address from Lens there is no Sign in button', async () => {
  await scan(signInCodeText('sir_R3q'))
  await fireEvent.press(within(await screen.findByTestId('signin-sheet')).getByTestId('signin-cancel'))
  expect(await screen.findByText('Paperly was told no. Nothing was shared.')).toBeTruthy()
  expect(sentAnything()).toEqual(['POST /api/signin/requests/sir_R3q/refuse'])
  expect(mockSigned).toEqual([])

  ask = { ...ASK, redirect_uri: undefined }
  fetched.length = 0
  await scan(signInCodeText('sir_R3q'))
  const sheet = within(await screen.findByTestId('signin-sheet'))
  expect(sheet.queryByTestId('signin-yes')).toBeNull()
  expect(sheet.getByText('This sign-in can’t be finished on this phone yet. Nothing was shared.')).toBeTruthy()
  expect(sentAnything()).toEqual([])
})

// B57.276 — the two sheets in Pocket (chat2.js SH.linkDevice and SH.signin; app.css's `.ph .sheet .facts`): Device, Where
// and Asked sit in the same frosted card as the rows under them, not on a grey block; "It can read and send your chats"
// wears the reference's ringed tick (You's Link a computer row: chat-people.test.tsx).
test('B57.276 — in Pocket: Device, Where and Asked sit in the rows’ frosted card, the first link row wears the ringed tick', async () => {
  const frost = (el: { props: Record<string, unknown> }) => {
    const { backgroundColor, boxShadow, borderRadius } = StyleSheet.flatten(el.props.style as StyleProp<ViewStyle>) ?? {}
    return { backgroundColor, boxShadow, borderRadius }
  }
  await scan(linkCode('cwp_Pa1r', webKey))
  const link = within(await screen.findByTestId('link-sheet'))
  expect(frost(link.getByTestId('link-facts'))).toEqual(frost(link.getByTestId('link-rows')))
  expect(within(link.getByTestId('link-rows')).getAllByTestId('icon-approvals', { includeHiddenElements: true })).toHaveLength(1)
  await fireEvent.press(link.getByText('Not now'))

  await scan(signInCodeText('sir_R3q'))
  const signin = within(await screen.findByTestId('signin-sheet'))
  expect(frost(signin.getByTestId('signin-facts'))).toEqual(frost(signin.getByTestId('signin-gets')))
})
