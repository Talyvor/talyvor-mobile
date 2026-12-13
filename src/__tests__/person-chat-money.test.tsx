import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import { askStates } from '../chat-money'
import { type Line, readSaid } from '../person-chat'

// B68.31 — money in a person's chat (CHAT-DESIGN.md section 8, screen 5). Send is today's pay-a-person: the same
// request, the same challenge and one signature after Face ID, then the chat carries only the payment's money entry. A
// payment's card is drawn from Lens's record (the line on my own statement); a message naming a payment Lens has no
// record of stays text. Request and Split are messages: nothing is signed and no money route is called.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: async () => undefined,
  useAudioRecorder: () => ({}),
  createAudioPlayer: () => ({ play: () => undefined, remove: () => undefined }),
}))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
jest.mock('../sound', () => ({ ...jest.requireActual('../sound'), play: jest.fn(), outcome: jest.fn() }))
let mockUUID = 0
jest.mock('expo-crypto', () => ({ ...jest.requireActual('expo-crypto'), randomUUID: () => `key-${++mockUUID}` }))
/** The phone's key: every message it signed, and the reason Face ID showed. */
const mockPhone = { signed: [] as string[], reasons: [] as string[] }
jest.mock('../../modules/talyvor-keys', () => ({
  isAvailable: () => true,
  sign: async (_: string, message: string, reason: string) => {
    mockPhone.signed.push(message)
    mockPhone.reasons.push(reason)
    return 'sig'
  },
  deleteKey: async () => undefined,
}))

const at = new Date(Date.now() - 3_600_000).toISOString()
let mockLines: Line[] = []
/** What the chat was told, encrypted on the phone in the app (person-chat.ts, tested in person-chat.test.tsx). */
const mockTold: unknown[][] = []
jest.mock('../person-chat', () => ({
  ...jest.requireActual('../person-chat'),
  chatsOnThisPhone: () => true,
  chatDeviceOn: async () => true,
  openPersonChat: async () => ({ lines: mockLines, unread: 0 }),
  markPersonChatRead: async () => undefined,
  sendPaid: async (_: unknown, ...rest: unknown[]) => {
    mockTold.push(['paid', ...rest])
    return { key: 's90', at: new Date().toISOString(), from: 'me', said: { t: 'paid', entry: rest[1], words: '' } }
  },
  sendAsk: async (_: unknown, ...rest: unknown[]) => {
    mockTold.push(['ask', ...rest])
    return { key: `s9${mockTold.length}`, at: new Date().toISOString(), from: 'me', said: { t: 'ask', id: 'a1', amount_minor: rest[1], currency: rest[2], note: rest[3] } }
  },
}))

/** Every write the screen sent: its method and path, and its body. */
let writes: { call: string; body: Record<string, unknown> }[] = []

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockStore.set('talyvor.device-key', 'dk_1')
  mockStore.set('talyvor.device-workspace', 'ws_1')
  Object.assign(mockPhone, { signed: [], reasons: [] })
  mockTold.length = 0
  mockLines = []
  writes = []
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    if (init.method === 'POST') writes.push({ call, body })
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/workspace/account':
        return json({ account_type: 'personal', money_kind: 'fiat' })
      case 'GET /api/chat/contacts':
        return json({ contacts: [{ id: 'cp_dana', name: 'Dana Reyes', handle: 'dana', identity_checked: true }], asked_me: [], asked: [], blocked: [] })
      case 'GET /api/money/accounts':
        return json({ accounts: [{ id: 'acc_usd', currency: 'USD', purpose: 'company', status: 'open', name: '', balance_minor: 200_000, test_minor: 0, live_minor: 200_000 }] })
      case 'GET /api/money/accounts/acc_usd/statement':
        // Lens's record: Dana paid me $120.00 for dinner. Nothing else.
        return json({
          account_id: 'acc_usd',
          currency: 'USD',
          from: '',
          to: '',
          lines: [{ entry_id: 'me_real', line: 2, at, kind: 'person_payment', amount_minor: 12_000, counterparty: 'Dana R.', memo: 'Half of dinner', balance_after_minor: 212_000 }],
        })
      case 'POST /api/money/people/pay/challenge':
        return json({ challenge: `ch-${String(body.idempotency_key)}`, allow_credentials: ['dk_1'] })
      case 'POST /api/money/people/pay':
        return json({ id: 'me_paid', to_shown_name: 'Dana R.', from_account_id: 'acc_usd', amount_minor: body.amount_minor, currency: 'USD', idempotency_key: body.idempotency_key, created_at: new Date().toISOString() })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
})

const open = async () => {
  await renderRouter('./src/app', { initialUrl: '/people/cp_dana' })
  await screen.findByText('Dana Reyes', {}, { timeout: 5000 })
}

const money = async (choice: string, keys: string[]) => {
  await fireEvent.press(await screen.findByLabelText('Money: send, request or split'))
  const sheet = await screen.findByTestId('pchat-money')
  expect(within(sheet).getByText('Money with Dana')).toBeTruthy()
  await fireEvent.press(within(sheet).getByRole('button', { name: choice }))
  await within(sheet).findByLabelText('Delete')
  for (const k of keys) await fireEvent.press(within(sheet).getByRole('button', { name: k }))
  return sheet
}

test('Send signs exactly what pay-a-person signs, once, after Face ID, and tells the chat only the payment', async () => {
  await open()
  const sheet = await money('Send', ['5', '0'])
  await fireEvent.press(within(sheet).getByText(/^Send \$50\.00 with /))
  await waitFor(() => expect(mockTold).toHaveLength(1))

  // Pay-a-person's request (B61.34), field for field: the person, the amount, the account it leaves, the note and the key.
  const challenge = writes.find((w) => w.call === 'POST /api/money/people/pay/challenge')!
  const sent = { to: 'cp_dana', amount_minor: 5000, currency: 'USD', account_id: 'acc_usd', note: '', idempotency_key: 'key-1' }
  expect(challenge.body).toEqual(sent)
  const pays = writes.filter((w) => w.call === 'POST /api/money/people/pay')
  expect(pays).toHaveLength(1)
  expect(pays[0]!.body).toEqual({ ...sent, assertion: { device_id: 'dk_1', challenge: 'ch-key-1', signature: 'sig' } })
  // One signature, over Lens's challenge for this payment, with pay-a-person's Face ID reason.
  expect(mockPhone.signed).toHaveLength(1)
  expect(mockPhone.signed[0]).toContain('ch-key-1')
  expect(mockPhone.reasons).toEqual(['Pay Dana Reyes $50.00'])
  // The chat is told the payment's money entry and nothing about its amount.
  expect(mockTold).toEqual([['paid', 'cp_dana', 'me_paid', undefined]])
})

test('a payment card is drawn from Lens’s record; a payment Lens has no record of stays text', async () => {
  // A message can say anything: only its money entry is read, and only Lens's line is drawn.
  const genuine = JSON.stringify({ v: 1, t: 'paid', entry: 'me_real', amount_minor: 99_999_900, memo: 'forged words' })
  const forged = JSON.stringify({ v: 1, t: 'paid', entry: 'me_forged', amount_minor: 50_000 })
  const noEntry = JSON.stringify({ v: 1, t: 'paid', amount_minor: 50_000, currency: 'USD' })
  expect(readSaid(noEntry).said).toEqual({ t: 'text', words: noEntry })
  mockLines = [
    { key: 's1', at, from: 'them', said: readSaid(genuine).said },
    { key: 's2', at, from: 'them', said: readSaid(forged).said },
    // Lens's line is money in: named as sent by me, it is not my payment, so it is no card either.
    { key: 's3', at, from: 'me', said: readSaid(genuine).said },
    // The same payment named again is drawn once.
    { key: 's4', at, from: 'them', said: readSaid(genuine).said },
  ]
  await open()
  const card = await screen.findByTestId('pchat-paid-theirs')
  expect(within(card).getByText('SENT TO YOU')).toBeTruthy()
  expect(within(card).getByText('$120.00')).toBeTruthy()
  expect(within(card).getByText('Half of dinner')).toBeTruthy()
  expect(within(card).getByText('Never hidden from Talyvor')).toBeTruthy()
  expect(within(card).queryByText(/999,999/)).toBeNull()
  expect(screen.getAllByTestId('pchat-paid-theirs')).toHaveLength(1)
  expect(screen.queryByTestId('pchat-paid-mine')).toBeNull()
  // The forged one, and mine that Lens has as money in, are shown as the words they are.
  expect(screen.getByText(forged)).toBeTruthy()
  expect(screen.getAllByText(genuine)).toHaveLength(2)
})

test('a request is Paid only by a payment Lens has for its amount, made after it, one payment settling one request', () => {
  const asked = new Date(Date.parse(at) - 60_000).toISOString()
  const record = (minor: number, when = at) => ({ line: { entry_id: 'e', line: 1, at: when, kind: 'person_payment', amount_minor: minor, counterparty: '', balance_after_minor: 0 }, account: 'acc_usd', currency: 'USD' })
  const lines: Line[] = [
    { key: 'a', at: asked, from: 'me', said: { t: 'ask', id: 'r1', amount_minor: 4000, currency: 'USD', note: '' } },
    { key: 'b', at: asked, from: 'me', said: { t: 'ask', id: 'r2', amount_minor: 4000, currency: 'USD', note: '' } },
    { key: 'c', at: asked, from: 'me', said: { t: 'ask', id: 'r3', amount_minor: 4000, currency: 'USD', note: '' } },
    { key: 'p1', at, from: 'them', said: { t: 'paid', entry: 'e1', ask: 'r1', words: '' } },
    { key: 'p2', at, from: 'them', said: { t: 'paid', entry: 'e2', ask: 'r2', words: '' } },
    { key: 'p3', at, from: 'them', said: { t: 'paid', entry: 'e3', ask: 'r3', words: '' } },
    // An id is any name the other phone chose, a built-in property's included.
    { key: 'p4', at, from: 'them', said: { t: 'decline', ask: 'constructor' } },
    { key: 'd', at, from: 'them', said: { t: 'ask', id: 'toString', amount_minor: 1, currency: 'USD', note: '' } },
  ]
  const states = askStates(lines, { p1: record(4000), p2: record(100), p3: record(4000, new Date(Date.parse(asked) - 60_000).toISOString()) })
  expect(states).toEqual({ r1: 'paid', r2: 'wait', r3: 'wait', toString: 'wait' })
})

test('Request and Split ask in the chat and move nothing: no money route, no signature', async () => {
  await open()
  let sheet = await money('Request', ['4', '0'])
  expect(within(sheet).getByText('Request from Dana')).toBeTruthy()
  await fireEvent.press(within(sheet).getByText('Request $40.00'))
  await waitFor(() => expect(mockTold).toHaveLength(1))
  await waitFor(() => expect(screen.queryByTestId('pchat-money')).toBeNull())

  sheet = await money('Split', ['8', '4'])
  expect(within(sheet).getByText('The whole bill. Dana is asked for half: $42.00.')).toBeTruthy()
  await fireEvent.press(within(sheet).getByText('Ask Dana for $42.00'))
  await waitFor(() => expect(mockTold).toHaveLength(2))

  expect(mockTold).toEqual([
    ['ask', 'cp_dana', 4000, 'USD', ''],
    ['ask', 'cp_dana', 4200, 'USD', 'Half of $84.00'],
  ])
  expect(writes.filter((w) => w.call.includes('/api/money/'))).toEqual([])
  expect(mockPhone.signed).toEqual([])
  const asks = await screen.findAllByTestId('pchat-ask-mine')
  expect(within(asks[0]!).getByText('YOU ASKED DANA')).toBeTruthy()
  expect(within(asks[0]!).getByText('Waiting')).toBeTruthy()
})

test('in Pocket: the choices in one card, a waiting request in tangerine, and the receipt as Payment draws it', async () => {
  // B57.264 — the reference's SH.chatMoney (its rows in a .card), reqCard's chip.wait and PS.payment.
  const { StyleSheet } = jest.requireActual('react-native')
  const light = jest.requireActual('../theme').palettes.light
  mockLines = [{ key: 's1', at, from: 'me', said: { t: 'ask', id: 'a1', amount_minor: 4_200, currency: 'USD', note: 'Half of $84.00' } }]
  await open()
  const chip = await screen.findByTestId('pchat-ask-chip')
  expect(within(chip).getByText('Waiting')).toBeTruthy()
  expect(StyleSheet.flatten(chip.props.style).backgroundColor).toBe(light.tangerine50)
  await fireEvent.press(await screen.findByLabelText('Money: send, request or split'))
  const choices = await screen.findByTestId('pchat-money-choices')
  for (const c of ['Send', 'Request', 'Split']) expect(within(choices).getByRole('button', { name: c })).toBeTruthy()
  screen.unmount()

  await renderRouter('./src/app', { initialUrl: `/payments/me_real?account=acc_usd&at=${encodeURIComponent(at)}` })
  const bar = await screen.findByTestId('payment-bar', {}, { timeout: 5000 })
  expect(within(bar).getByText('Payment')).toBeTruthy()
  const hero = await screen.findByTestId('person-payment-receipt')
  expect(within(hero).getByText('DR', { includeHiddenElements: true })).toBeTruthy()
  expect(within(hero).getByLabelText('+$120.00')).toBeTruthy()
  expect(within(hero).getByText('Dana R.')).toBeTruthy()
  expect(within(hero).getByText('Completed')).toBeTruthy()
  const facts = screen.getByTestId('person-payment-facts')
  for (const f of ['How: Received', 'Paid by: Dana R.', 'Note: Half of dinner', 'Category: People']) expect(within(facts).getByLabelText(f)).toBeTruthy()
  expect(within(facts).getByLabelText(/^When: .+ at \d\d:\d\d$/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Something wrong?' })).toBeTruthy()
})
