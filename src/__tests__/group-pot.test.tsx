import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import type { GroupView } from '../group-chat'
import { forgetGroupRooms } from '../group-pot'
import { deviceMessage } from '../keys'

// B68.44 — the pot in a group on the phone (CHAT-DESIGN.md section 8, screen 6). Add to the pot signs exactly what
// pay-a-person signs: the same request without its `to`, one signature over Lens's challenge after Face ID. A member the
// room's owner has not let spend sees Pay from the pot greyed with Lens's reason. Split a cost is a message: no money
// route and no signature.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('expo-audio', () => ({ createAudioPlayer: () => ({ play: () => undefined, remove: () => undefined }) }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
jest.mock('../sound', () => ({ ...jest.requireActual('../sound'), play: jest.fn(), outcome: jest.fn() }))
let mockUUID = 0
jest.mock('expo-crypto', () => ({ ...jest.requireActual('expo-crypto'), randomUUID: () => `key-${++mockUUID}` }))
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
jest.mock('../person-chat', () => ({ ...jest.requireActual('../person-chat'), chatsOnThisPhone: () => true }))
jest.mock('../chat-device', () => ({ ...jest.requireActual('../chat-device'), thisChatDevice: async () => 'dev_bob' }))
/** What the group was told, encrypted on the phone in the app (group-chat.ts, tested in group-chat.test.tsx). */
const mockTold: string[] = []
jest.mock('../group-chat', () => ({
  ...jest.requireActual('../group-chat'),
  openGroupChat: async (): Promise<GroupView> => ({
    group: 'Z3JvdXAx',
    name: 'Lisbon trip',
    people: [
      { person: 'cp_dana', role: 'admin', since: '' },
      { person: 'cp_bob', role: 'member', you: true, since: '' },
    ],
    you: { person: 'cp_bob', role: 'member', you: true, since: '' },
    who: {},
    names: { cp_dana: 'Dana Reyes' },
    unread: 0,
    lines: [],
  }),
  markGroupRead: async () => undefined,
  sendGroupWords: async (_: unknown, __: string, words: string) => {
    mockTold.push(words)
    return { key: 'w1', at: new Date().toISOString(), from: 'me', said: { t: 'text', words } }
  },
}))

/** Every write the screen sent: its method and path, and its body. */
let writes: { call: string; body: Record<string, unknown> }[] = []
let maySpend = false

beforeEach(() => {
  forgetGroupRooms()
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockStore.set('talyvor.device-key', 'dk_1')
  mockStore.set('talyvor.device-workspace', 'ws_bob')
  Object.assign(mockPhone, { signed: [], reasons: [] })
  mockTold.length = 0
  writes = []
  maySpend = false
  const earlier = new Date(Date.now() - 600_000).toISOString()
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    if (init.method === 'POST') writes.push({ call, body })
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_bob' })
      case 'GET /api/workspace/account':
        return json({ account_type: 'personal', money_kind: 'fiat' })
      case 'GET /api/money/accounts':
        return json({
          accounts: [
            { id: 'acc_usd', currency: 'USD', purpose: 'company', status: 'open', name: '', balance_minor: 90_000, test_minor: 0, live_minor: 90_000 },
            { id: 'acc_eur', currency: 'EUR', purpose: 'company', status: 'open', name: '', balance_minor: 125_000, test_minor: 0, live_minor: 125_000 },
          ],
        })
      case 'GET /api/rooms':
        return json({ rooms: [], joined: [{ id: 'room_pub', title: 'Open', visibility: 'public', status: 'open' }, { id: 'room_lt', title: 'Lisbon trip', visibility: 'private', status: 'open' }], invited: [] })
      case 'GET /api/rooms/room_lt':
        return json({
          id: 'room_lt',
          title: 'Lisbon trip',
          description: '',
          visibility: 'private',
          status: 'open',
          member_count: 3,
          chat_group_id: 'Z3JvdXAx',
          terms: { spend_policy: 'members_with_spend' },
          members: [
            { workspace_id: 'ws_dana', workspace_name: 'Dana Reyes', role: 'owner', may_spend: true, joined_at: earlier },
            { workspace_id: 'ws_bob', workspace_name: 'Bob Lind', role: 'member', may_spend: maySpend, joined_at: earlier },
            { workspace_id: 'ws_luca', workspace_name: 'Luca Moretti', role: 'member', may_spend: false, joined_at: earlier },
          ],
          me: { workspace_id: 'ws_bob', workspace_name: 'Bob Lind', role: 'member', may_spend: maySpend, joined_at: earlier },
        })
      case 'GET /api/rooms/room_lt/pot':
        return json({
          pot: { room_id: 'room_lt', currency: 'EUR', goal_minor: 150_000, split: 'equal', split_line: 'Split equally between 3', owner: false, created_at: earlier },
          held: { test_minor: 124_000, live_minor: 0 },
          shares: [{ kind: 'add', payer: 'Dana R.', mine: false, amount_minor: 40_000, currency: 'EUR', entry_id: 'me_dana', created_at: earlier }],
        })
      case 'POST /api/rooms/room_lt/pot/add/challenge':
        return json({ challenge: `ch-${String(body.idempotency_key)}`, allow_credentials: ['dk_1'] })
      case 'POST /api/rooms/room_lt/pot/add':
        return json({ payment: { id: 'me_add', to_shown_name: 'Dana R.', from_account_id: 'acc_eur', amount_minor: body.amount_minor, currency: 'EUR', idempotency_key: body.idempotency_key, created_at: new Date().toISOString() }, split_line: 'Split equally between 3' }, 201)
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
})

const open = async () => {
  await renderRouter('./src/app', { initialUrl: '/groups/Z3JvdXAx' })
  return screen.findByTestId('gchat-pot', {}, { timeout: 5000 })
}

const thePot = async () => {
  await fireEvent.press(screen.getByLabelText('The pot: add, pay or split'))
  const sheet = await screen.findByTestId('gchat-pot-sheet')
  expect(within(sheet).getByText('Lisbon trip holds €1,240.00. Everyone here sees every move.')).toBeTruthy()
  return sheet
}

test('the pot sits under the header with its goal and split, and Add signs exactly what pay-a-person signs, once, after Face ID', async () => {
  const card = await open()
  expect(within(card).getByTestId('gchat-pot-amount')).toHaveTextContent('€1,240.00')
  expect(within(card).getByLabelText('€1,240.00 of the €1,500.00 goal')).toBeTruthy()
  expect(within(card).getByText('Split equally between 3')).toBeTruthy()
  // A move of the pot is a centred line from Lens's record.
  expect(await screen.findByText(/^Dana added €400\.00 to the pot · /)).toBeTruthy()

  const sheet = await thePot()
  await fireEvent.press(within(sheet).getByRole('button', { name: 'Add to the pot' }))
  expect(await within(sheet).findByText('From your Euro balance. It holds €1,250.00.')).toBeTruthy()
  await fireEvent.press(within(sheet).getByRole('radio', { name: '€100' }))
  await fireEvent.press(within(sheet).getByText(/^Add €100\.00 with /))
  await waitFor(() => expect(writes.filter((w) => w.call === 'POST /api/rooms/room_lt/pot/add')).toHaveLength(1))

  // Pay-a-person's request (B61.34) field for field, without its `to`: Lens names the pot's owner.
  const add = { amount_minor: 10_000, currency: 'EUR', account_id: 'acc_eur', note: '', idempotency_key: 'key-1' }
  expect(writes.find((w) => w.call === 'POST /api/rooms/room_lt/pot/add/challenge')!.body).toEqual(add)
  expect(writes.find((w) => w.call === 'POST /api/rooms/room_lt/pot/add')!.body).toEqual({ ...add, assertion: { device_id: 'dk_1', challenge: 'ch-key-1', signature: 'sig' } })
  // One signature, the phone's message over Lens's challenge, as pay-a-person signs.
  expect(mockPhone.signed).toEqual([deviceMessage('ch-key-1')])
  expect(mockPhone.reasons).toEqual(['Add €100.00 to the pot'])
  // Nothing else moved money.
  expect(writes.filter((w) => /\/pay$|\/people\/pay/.test(w.call))).toEqual([])
})

test('a member the owner has not let spend sees Pay from the pot greyed with its reason, and it opens nothing', async () => {
  await open()
  const sheet = await thePot()
  const pay = within(sheet).getByRole('button', { name: 'Pay from the pot' })
  expect(pay).toBeDisabled()
  expect(within(sheet).getByText('The room’s owner has not let you spend its budget. Ask the owner or an editor.')).toBeTruthy()
  await fireEvent.press(pay)
  expect(within(sheet).queryByText('Who gets it?')).toBeNull()
  expect(within(sheet).getByRole('button', { name: 'Add to the pot' })).toBeEnabled()
})

test('a member the owner lets spend has Pay from the pot, with the group’s people to pay', async () => {
  maySpend = true
  await open()
  const sheet = await thePot()
  const pay = within(sheet).getByRole('button', { name: 'Pay from the pot' })
  expect(pay).toBeEnabled()
  expect(within(sheet).getByText('The people the group named say yes')).toBeTruthy()
  await fireEvent.press(pay)
  await fireEvent.press(await within(sheet).findByRole('link', { name: 'Pay Dana Reyes' }))
  await within(sheet).findByLabelText('Delete')
  for (const k of ['2', '0']) await fireEvent.press(within(sheet).getByRole('button', { name: k }))
  // A refused payment pressed again is the same payment: one key, so Lens pays it once.
  await fireEvent.press(within(sheet).getByText('Pay €20.00 to Dana Reyes'))
  await waitFor(() => expect(writes.filter((w) => w.call === 'POST /api/rooms/room_lt/pot/pay')).toHaveLength(1))
  await fireEvent.press(await within(sheet).findByText('Pay €20.00 to Dana Reyes'))
  await waitFor(() => expect(writes.filter((w) => w.call === 'POST /api/rooms/room_lt/pot/pay')).toHaveLength(2))
  const [first, again] = writes.filter((w) => w.call === 'POST /api/rooms/room_lt/pot/pay').map((w) => w.body)
  expect(first).toEqual({ to: 'cp_dana', amount_minor: 2000, currency: 'EUR', note: '', idempotency_key: expect.stringMatching(/^key-/) })
  expect(again).toEqual(first)
  expect(mockPhone.signed).toEqual([])
})

test('Split a cost tells the group each share by the split agreed up front and moves nothing', async () => {
  await open()
  const sheet = await thePot()
  await fireEvent.press(within(sheet).getByRole('button', { name: 'Split a cost' }))
  await within(sheet).findByLabelText('Delete')
  for (const k of ['4', '1', '2']) await fireEvent.press(within(sheet).getByRole('button', { name: k }))
  await fireEvent.changeText(within(sheet).getByLabelText('What for'), 'the flat')
  await fireEvent.press(within(sheet).getByText('Share the split'))
  await waitFor(() => expect(mockTold).toHaveLength(1))
  // Equal between the room's three members; the cent rounding leaves goes to the first.
  expect(mockTold[0]).toBe('Split €412.00 for the flat by the shares agreed up front: Dana Reyes €137.34, You €137.33, Luca Moretti €137.33')
  expect(writes.filter((w) => w.call.includes('/pot/') || w.call.includes('/money/'))).toEqual([])
  expect(mockPhone.signed).toEqual([])
})

// B57.280 — the pot in Pocket, as the chat reference draws screen 6 (ic('pot'), .potstrip, SH.potMoney, SH.potAdd's preset).
test('the pot is drawn in Pocket: its own mark on the card and each move, three plain rows on The pot, and Add’s three amounts as one choice', async () => {
  const card = await open()
  expect(within(card).getByTestId('icon-pot', { includeHiddenElements: true })).toBeTruthy()
  await screen.findByText(/^Dana added €400\.00 to the pot · /)
  expect(within(screen.getByTestId('gchat-pot-line')).getByTestId('icon-pot', { includeHiddenElements: true })).toBeTruthy()

  const sheet = await thePot()
  // Add to the pot is a row like the others: no filled ink circle.
  const rows = within(within(sheet).getByTestId('gchat-pot-choices'))
  expect(rows.getByTestId('icon-plus', { includeHiddenElements: true }).props.color).toBe(rows.getByTestId('icon-swap', { includeHiddenElements: true }).props.color)
  await fireEvent.press(within(sheet).getByRole('button', { name: 'Add to the pot' }))
  const presets = await within(sheet).findByTestId('gchat-pot-presets')
  expect(within(presets).getAllByRole('radio').map((r) => r.props.accessibilityLabel)).toEqual(['€50', '€100', '€200'])
  await fireEvent.press(within(presets).getByRole('radio', { name: '€100' }))
  expect(within(presets).getByRole('radio', { name: '€100' })).toBeChecked()
  // The sheet ends at its button: the split line is the card's, not Add's.
  expect(within(sheet).queryByText('Split equally between 3')).toBeNull()
})
