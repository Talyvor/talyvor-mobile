import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import type { GroupView } from '../group-chat'
import { forgetGroupRooms } from '../group-pot'
import { deviceMessage } from '../keys'
import type { Line } from '../person-chat'

// B68.46 — a gift drop in a group on the phone (Lens B68.42). The sender signs once, after Face ID, over exactly the
// challenge Lens gives for the drop: the group, the total, the currency, the shares and the expiry, with the account,
// the note and the key. The thread draws a drop as a card from Lens's record: a member claims a share once and signs
// nothing; the sender has no Claim; a message naming a drop Lens has no record of here is text.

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
/** The group's lines as the phone holds them, and each gift the group was told of (encrypted on the phone in the app). */
let mockLines: Line[] = []
const mockGiftsTold: { drop: string; words: string }[] = []
jest.mock('../group-chat', () => ({
  ...jest.requireActual('../group-chat'),
  openGroupChat: async (): Promise<GroupView> => ({
    group: 'Z3JvdXAx',
    name: 'Lisbon trip',
    people: [
      { person: 'cp_dana', role: 'admin', since: '' },
      { person: 'cp_luca', role: 'member', since: '' },
      { person: 'cp_bob', role: 'member', you: true, since: '' },
    ],
    you: { person: 'cp_bob', role: 'member', you: true, since: '' },
    who: {},
    names: { cp_dana: 'Dana Reyes', cp_luca: 'Luca Moretti' },
    unread: 0,
    lines: mockLines,
  }),
  markGroupRead: async () => undefined,
  sendGroupGift: async (_: unknown, __: string, drop: string, words: string) => {
    mockGiftsTold.push({ drop, words })
    return { key: 's9', at: new Date().toISOString(), from: 'me', said: { t: 'gift', drop, words } }
  },
}))

let writes: { call: string; body: Record<string, unknown> }[] = []
/** Lens's gift drops, by id, as this person reads them. */
let drops: Record<string, Record<string, unknown>> = {}

const later = () => new Date(Date.now() + 3_600_000).toISOString()
const drop = (over: Record<string, unknown>) => ({
  id: 'gd_1',
  group_id: 'Z3JvdXAx',
  from: 'Dana R.',
  total_minor: 2000,
  currency: 'EUR',
  shares: 4,
  share_minor: 500,
  shares_left: 3,
  funding: 'test',
  expires_at: later(),
  expired: false,
  mine: false,
  claimed: false,
  may_claim: true,
  created_at: new Date().toISOString(),
  ...over,
})
const giftLine = (key: string, id: string, from: 'me' | 'them', words: string): Line => ({ key, at: new Date().toISOString(), from, said: { t: 'gift', drop: id, words } })

beforeEach(() => {
  forgetGroupRooms()
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockStore.set('talyvor.device-key', 'dk_1')
  mockStore.set('talyvor.device-workspace', 'ws_bob')
  Object.assign(mockPhone, { signed: [], reasons: [] })
  mockLines = []
  mockGiftsTold.length = 0
  writes = []
  drops = {}
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    if (init.method === 'POST') writes.push({ call, body })
    const gift = /^GET \/api\/chat\/gifts\/([^/]+)$/.exec(call)
    if (gift) return drops[gift[1]!] ? json(drops[gift[1]!]) : json({ error: 'economy: no such gift drop' }, 404)
    const claim = /^POST \/api\/chat\/gifts\/([^/]+)\/claim$/.exec(call)
    if (claim) {
      const was = drops[claim[1]!]!
      drops[claim[1]!] = { ...was, shares_left: (was.shares_left as number) - 1, claimed: true, may_claim: false }
      return json({ claim: { share: 2, amount_minor: 500, currency: 'EUR', funding: 'test', entry_id: 'me_claim', created_at: new Date().toISOString() }, gift: drops[claim[1]!] }, 201)
    }
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_bob' })
      case 'GET /api/workspace/account':
        return json({ account_type: 'personal', money_kind: 'fiat' })
      case 'GET /api/money/accounts':
        return json({ accounts: [{ id: 'acc_eur', currency: 'EUR', purpose: 'company', status: 'open', name: '', balance_minor: 125_000, test_minor: 0, live_minor: 125_000 }] })
      case 'GET /api/rooms':
        return json({ rooms: [], joined: [], invited: [] })
      case 'POST /api/chat/groups/Z3JvdXAx/gifts/challenge':
        return json({ challenge: `gift-ch-${String(body.idempotency_key)}`, allow_credentials: ['dk_1'] })
      case 'POST /api/chat/groups/Z3JvdXAx/gifts':
        drops.gd_new = drop({ id: 'gd_new', from: 'Bob L.', total_minor: body.total_minor, share_minor: 1000, shares: body.shares, shares_left: body.shares, mine: true, may_claim: false })
        return json(drops.gd_new, 201)
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
})

const open = async () => {
  await renderRouter('./src/app', { initialUrl: '/groups/Z3JvdXAx' })
  await screen.findByTestId('gchat-first-line', {}, { timeout: 5000 })
}

test('the sender signs exactly the challenge Lens gives for the drop, once, after Face ID, and the group gets the card', async () => {
  await open()
  await fireEvent.press(await screen.findByLabelText('Gift drop'))
  const sheet = await screen.findByTestId('gchat-gift-sheet')
  await within(sheet).findByText('From your Euro balance. It holds €1,250.00.')
  for (const k of ['2', '0']) await fireEvent.press(within(sheet).getByRole('button', { name: k }))
  // The other two people here: two shares of €10.00, open for 24 hours.
  expect(within(sheet).getByTestId('gchat-gift-shares')).toHaveTextContent('2')
  expect(within(sheet).getByLabelText('Each share: €10.00')).toBeTruthy()
  const before = Date.now()
  await fireEvent.press(within(sheet).getByText(/^Drop €20\.00 with /))
  await waitFor(() => expect(writes.filter((w) => w.call === 'POST /api/chat/groups/Z3JvdXAx/gifts')).toHaveLength(1))

  const draft = writes.find((w) => w.call === 'POST /api/chat/groups/Z3JvdXAx/gifts/challenge')!.body
  expect(draft).toEqual({ total_minor: 2000, currency: 'EUR', shares: 2, expires_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/), account_id: 'acc_eur', note: '', idempotency_key: 'key-1' })
  // Within Lens's 24 hours.
  const until = Date.parse(draft.expires_at as string)
  expect(until).toBeGreaterThan(before + 23 * 3_600_000)
  expect(until).toBeLessThanOrEqual(before + 24 * 3_600_000)
  // The drop is the very draft the challenge named, with one signature: the phone's message over that challenge.
  expect(writes.find((w) => w.call === 'POST /api/chat/groups/Z3JvdXAx/gifts')!.body).toEqual({ ...draft, assertion: { device_id: 'dk_1', challenge: 'gift-ch-key-1', signature: 'sig' } })
  expect(mockPhone.signed).toEqual([deviceMessage('gift-ch-key-1')])
  expect(mockPhone.reasons).toEqual(['Drop €20.00 as a gift'])
  // The group is told the drop's id; the card is Lens's record, and the sender has no Claim.
  expect(mockGiftsTold).toEqual([{ drop: 'gd_new', words: 'Gift drop: €20.00 in 2 shares' }])
  const card = await screen.findByTestId('gchat-gift')
  expect(within(card).getByText('From you · €10.00 each')).toBeTruthy()
  expect(within(card).queryByText(/^Claim €/)).toBeNull()
  expect(writes.filter((w) => w.call.endsWith('/claim'))).toEqual([])
})

test('a member claims a share once, signing nothing, and the card then says so', async () => {
  drops.gd_1 = drop({})
  mockLines = [giftLine('r1', 'gd_1', 'them', 'Gift drop: €20.00 in 4 shares')]
  await open()
  const card = await screen.findByTestId('gchat-gift')
  expect(within(card).getByTestId('gchat-gift-total')).toHaveTextContent('€20.00')
  expect(within(card).getByText('From Dana R. · €5.00 each')).toBeTruthy()
  expect(within(card).getByTestId('gchat-gift-left')).toHaveTextContent(/^3 of 4 left · until \d\d:\d\d$/)
  const claim = within(card).getByText('Claim €5.00')
  await fireEvent.press(claim)
  await screen.findByText('You claimed €5.00.')
  expect(writes.filter((w) => w.call === 'POST /api/chat/gifts/gd_1/claim')).toHaveLength(1)
  expect(within(screen.getByTestId('gchat-gift')).queryByText(/^Claim €/)).toBeNull()
  expect(within(screen.getByTestId('gchat-gift')).getByTestId('gchat-gift-left')).toHaveTextContent(/^2 of 4 left/)
  // The claimer receives money: no Face ID, no signature.
  expect(mockPhone.signed).toEqual([])
})

test('the sender’s own drop has no Claim, even when the record says a share may be claimed', async () => {
  drops.gd_1 = drop({ from: 'Bob L.', mine: true, may_claim: true })
  mockLines = [giftLine('s1', 'gd_1', 'me', 'Gift drop: €20.00 in 4 shares')]
  await open()
  const card = await screen.findByTestId('gchat-gift')
  expect(within(card).getByText('Your gift. The people here claim it.')).toBeTruthy()
  expect(within(card).queryByText(/^Claim €/)).toBeNull()
})

test('a forged drop card shows as text: no record, another chat’s drop, or someone else’s drop passed off as theirs', async () => {
  drops.gd_other = drop({ id: 'gd_other', group_id: 'b3RoZXI' })
  drops.gd_bobs = drop({ id: 'gd_bobs', mine: true, may_claim: false })
  mockLines = [
    giftLine('r1', 'gd_forged', 'them', 'Gift drop: €500.00 in 5 shares'),
    giftLine('r2', 'gd_other', 'them', 'Gift drop: €20.00 in 4 shares from elsewhere'),
    giftLine('r3', 'gd_bobs', 'them', 'Gift drop: €20.00 in 4 shares, mine'),
  ]
  await open()
  await screen.findByText('Gift drop: €500.00 in 5 shares')
  await screen.findByText('Gift drop: €20.00 in 4 shares from elsewhere')
  await screen.findByText('Gift drop: €20.00 in 4 shares, mine')
  // Each drop was read from Lens, and none of them is drawn as a card.
  const read = () => new Set((globalThis.fetch as jest.Mock).mock.calls.map(([u]) => String(u)).filter((u) => u.includes('/api/chat/gifts/')))
  await waitFor(() => expect(read()).toEqual(new Set(['gd_forged', 'gd_other', 'gd_bobs'].map((d) => `https://bff.test/api/chat/gifts/${d}`))))
  await act(async () => undefined)
  expect(screen.queryByTestId('gchat-gift')).toBeNull()
  expect(screen.queryByText(/^Claim €/)).toBeNull()
})

// B57.284 — the gift drop in Pocket, as the nearest screens draw the same things: the pot's Add sheet (its choices as
// one row of 48-high pills on the sheet's tint) and the person chat's payment card (its dashed foot saying the payment
// is never hidden). Without a pot the money button wears the gift's own mark, not a currency sign.
test('the gift drop is drawn in Pocket: the gift mark on the money button, the sheet’s pills and steppers, and the card’s foot', async () => {
  drops.gd_1 = drop({})
  mockLines = [giftLine('r1', 'gd_1', 'them', 'Gift drop: €20.00 in 4 shares')]
  await open()
  const money = await screen.findByLabelText('Gift drop')
  expect(within(money).getByTestId('icon-gift', { includeHiddenElements: true })).toBeTruthy()

  const card = await screen.findByTestId('gchat-gift')
  expect(within(card).getByText('Never hidden from Talyvor')).toBeTruthy()
  expect(within(card).getByRole('button', { name: 'Claim €5.00' })).toHaveStyle({ alignSelf: 'stretch' })

  await fireEvent.press(money)
  const sheet = await screen.findByTestId('gchat-gift-sheet')
  const fewer = within(sheet).getByRole('button', { name: 'One share fewer' })
  expect(within(fewer).getByTestId('icon-minus', { includeHiddenElements: true })).toBeTruthy()
  for (const r of within(within(sheet).getByTestId('gchat-gift-until')).getAllByRole('radio')) expect(r).toHaveStyle({ height: 48 })
})
