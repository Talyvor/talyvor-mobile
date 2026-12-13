import { renderRouter, screen, waitFor, within } from 'expo-router/testing-library'
import { StyleSheet } from 'react-native'

import { type Line, readSaid } from '../person-chat'

// B69.38 — the live card of a shared plan in a chat with a person (CHAT-DESIGN.md section 10, screen 16). The message
// carries only the plan's link; the card is drawn from Lens's read of that link (the BFF's GET /api/public/plans/{token},
// Lens B69.4), which is what the page outside Talyvor shows. A message that looks like a card but doesn't resolve to a
// real share token is text; a link this phone read live that is now off is "No longer shared".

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

const at = new Date(Date.now() - 3_600_000).toISOString()
let mockLines: Line[] = []
/** The plan links this phone read live before. */
const mockSeen = new Set<string>()
jest.mock('../person-chat', () => ({
  ...jest.requireActual('../person-chat'),
  chatsOnThisPhone: () => true,
  chatDeviceOn: async () => true,
  openPersonChat: async () => ({ lines: mockLines, unread: 0 }),
  markPersonChatRead: async () => undefined,
  plansSeen: async () => new Set(mockSeen),
  markPlansSeen: async (tokens: string[]) => void tokens.forEach((t) => mockSeen.add(t)),
}))

const LIVE = 'LiveLiveLiveLiveLiveLiveLiveLive'
const OFF = 'OffOffOffOffOffOffOffOffOffOff00'
const NEVER = 'NeverNeverNeverNeverNeverNever00'
const link = (t: string) => `https://bff.test/plan/${t}`
const said = (body: object) => readSaid(JSON.stringify({ v: 1, ...body })).said

/** Lens's read of the live link, as the page outside Talyvor gets it. */
let page: Record<string, unknown> = {}
const paris = {
  title: 'Paris for two',
  days: ['2026-12-11', '2026-12-12', '2026-12-13'],
  items: [
    { day: '2026-12-11', kind: 'stays', title: 'Maison Verre, 2 nights', chosen: true, price: { amount_minor: 29_800, currency: 'EUR' } },
    { day: '2026-12-12', kind: 'events', title: 'Nova Quartet, 20:00', chosen: true, price: { amount_minor: 8_400, currency: 'EUR' } },
    { day: '2026-12-12', kind: 'events', title: 'Not chosen', chosen: false },
  ],
  shared_at: at,
  updated_at: at,
}
let calls: string[] = []

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockSeen.clear()
  mockLines = []
  calls = []
  page = paris
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    calls.push(`${init.method ?? 'GET'} ${path} ${new Headers(init.headers).has('Authorization') ? 'session' : 'none'}`)
    switch (path) {
      case '/auth/me':
        return json({ workspace_id: 'ws_1' })
      case '/api/workspace/account':
        return json({ account_type: 'personal', money_kind: 'fiat' })
      case '/api/chat/contacts':
        return json({ contacts: [{ id: 'cp_dana', name: 'Dana Reyes', handle: 'dana', identity_checked: true }], asked_me: [], asked: [], blocked: [] })
      case '/api/money/accounts':
        return json({ accounts: [] })
      case `/api/public/plans/${LIVE}`:
        return json(page)
    }
    return json({ error: 'plan not found' }, 404)
  }) as unknown as typeof fetch
})

const open = async () => {
  await renderRouter('./src/app', { initialUrl: '/people/cp_dana' })
  await screen.findByText('Dana Reyes', {}, { timeout: 5000 })
}

test('a plan message is only its link: one of ours with a real token shape, or text', () => {
  expect(said({ t: 'plan', link: link(LIVE) })).toEqual({ t: 'plan', token: LIVE, words: link(LIVE) })
  // Another site's address, a token of the wrong shape, or no link at all is not a plan.
  expect(said({ t: 'plan', link: `https://evil.example/plan/${LIVE}` })).toEqual({ t: 'text', words: `https://evil.example/plan/${LIVE}` })
  expect(said({ t: 'plan', link: link('short') })).toEqual({ t: 'text', words: link('short') })
  expect(said({ t: 'plan', link: `${link(LIVE)}?x=1` }).t).toBe('text')
  expect(said({ t: 'plan', title: 'Paris for two', each: 28_420 }).t).toBe('text')
})

test('the card is Lens’s read of the link, read with no session, and shows only what the page shows', async () => {
  // The message says other things too; only its link is read.
  mockLines = [{ key: 's1', at, from: 'them', said: said({ t: 'plan', link: link(LIVE), title: 'Forged title', each_person_minor: 1 }) }]
  await open()
  const card = await screen.findByTestId('live-plan-card')
  expect(within(card).getByText('PLAN · LIVE')).toBeTruthy()
  expect(within(card).getByText('Paris for two')).toBeTruthy()
  expect(within(card).getByTestId('live-plan-line').props.children).toBe('Fri 11 to Sun 13 Dec · Maison Verre, 2 nights, Nova Quartet, 20:00')
  expect(within(card).getByText('Open the plan')).toBeTruthy()
  expect(within(card).getByText('It changes when the plan changes.')).toBeTruthy()
  // Prices and Who is going are off on this page: no prices, no names.
  expect(within(card).queryByText('Each person')).toBeNull()
  expect(within(card).queryByText('In so far')).toBeNull()
  expect(within(card).queryByText(/€/)).toBeNull()
  expect(screen.queryByText('Forged title')).toBeNull()
  // The public read only, with no session: never the owner's plan.
  expect(calls).toContain(`GET /api/public/plans/${LIVE} none`)
  expect(calls.filter((c) => c.startsWith('GET /api/plans'))).toEqual([])
  expect(mockSeen.has(LIVE)).toBe(true)
})

test('with Prices and Who is going on, the card shows each person’s part and who is in, as the page does', async () => {
  page = { ...paris, totals: [{ currency: 'EUR', total_minor: 38_200, each_person_minor: 19_100 }], shared_by: 'Nicolai' }
  mockLines = [{ key: 's1', at, from: 'me', said: said({ t: 'plan', link: link(LIVE) }) }]
  await open()
  const card = await screen.findByTestId('live-plan-card')
  expect(within(card).getByText('Each person')).toBeTruthy()
  expect(within(card).getByTestId('live-plan-each').props.children).toBe('€191.00')
  expect(within(card).getByText('In so far')).toBeTruthy()
  expect(within(card).getByTestId('live-plan-in').props.children).toBe('Nicolai')
})

test('a forged card is text; a link switched off after it was read live says "No longer shared"', async () => {
  mockSeen.add(OFF)
  mockLines = [
    { key: 's1', at, from: 'them', said: said({ t: 'plan', link: link(NEVER) }) },
    { key: 's2', at, from: 'them', said: said({ t: 'plan', link: link(OFF) }) },
  ]
  await open()
  const off = await screen.findByTestId('live-plan-off')
  expect(within(off).getByText('No longer shared')).toBeTruthy()
  await waitFor(() => expect(calls).toContain(`GET /api/public/plans/${NEVER} none`))
  expect(screen.getByText(link(NEVER))).toBeTruthy()
  expect(screen.queryByTestId('live-plan-card')).toBeNull()
  expect(screen.getAllByTestId('live-plan-off')).toHaveLength(1)
})

test('B57.268 — in Pocket: the picture 104 high, the title 19, "Open the plan" a filled 44-high button, and my card’s time with its ticks', async () => {
  mockLines = [{ key: 's1', at, from: 'me', said: said({ t: 'plan', link: link(LIVE) }) }]
  await open()
  const card = await screen.findByTestId('live-plan-card')
  // The reference's .mcard: 318 wide on the page plane with its hairline ring, and .pic.wide is 104 high.
  expect(StyleSheet.flatten(card.props.style)).toMatchObject({ width: 318, borderRadius: 22, backgroundColor: '#FFFFFF' })
  expect(StyleSheet.flatten(within(card).getByTestId('live-plan-picture-place').props.style).height).toBe(104)
  expect(StyleSheet.flatten(within(card).getByTestId('live-plan-title').props.style).fontSize).toBe(19)
  // .btn.sec on a card: cloud-2, 44 high.
  expect(StyleSheet.flatten(within(card).getByTestId('live-plan-open').props.style)).toMatchObject({ height: 44, backgroundColor: '#ECEEF2' })
  expect(within(card).getByLabelText('Sent')).toBeTruthy()
})
