import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'
import { Share } from 'react-native'

import { addFirstLine, addLastLine, NEVER_LINE, STRIP_LINE, withoutMetadata, withPlans } from '../plan-services'

// B69.30 — Services and Plans, stage 1, in an agent's chat on the phone (CHAT-DESIGN.md sections 9 and 10: screen 12 up to
// the plan card, 15 and 16): options as solid cards cheapest first, choosing one changes the plan; the plan card; the +
// sheet with its first and locked last lines, a photo leaving without its EXIF and GPS; an option in full; two side by
// side; the share sheet; and "Plan ready: [title]" in the chat list.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))

// A JPEG as a phone takes it: its start, an APP1 with EXIF and GPS, a quantisation table, then the picture's own data.
const EXIF = [0xff, 0xe1, 0x00, 0x0c, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x47, 0x50, 0x53, 0x21]
const DQT = [0xff, 0xdb, 0x00, 0x04, 0x01, 0x02]
const SCAN = [0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9]
const PHOTO = new Uint8Array([0xff, 0xd8, ...EXIF, ...DQT, ...SCAN])
const mockPicked = { bytes: PHOTO }
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///photo.jpg', fileName: 'IMG_0001.jpg', width: 10, height: 10 }] })),
}))
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: null })) }))
jest.mock('expo-file-system', () => ({
  ...jest.requireActual('expo-file-system'),
  File: class {
    uri: string
    constructor(uri: string) {
      this.uri = uri
    }
    async bytes() {
      return mockPicked.bytes
    }
  },
}))
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }))

const juno = { id: 'ag_1', name: 'Juno', description: 'Books trips', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z', fiat_currency: 'EUR', wallet_kind: 'fiat' }
const today = (h: number, m: number) => {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}
const item = (id: string, title: string, minor: number | null, extra: Record<string, unknown> = {}) => ({
  id,
  service: 'svc_ht',
  ref: `ref_${id}`,
  kind: 'stays',
  day: '2026-12-11',
  title,
  where: 'Marais, Paris',
  from: '2026-12-11T15:00:00Z',
  to: '2026-12-13T11:00:00Z',
  price: minor === null ? null : { amount_minor: minor, currency: 'EUR' },
  cancellable_until: null,
  source: 'Harbour Trips',
  test: true,
  state: 'option',
  added_at: '2026-12-10T09:38:00Z',
  ...extra,
})

let verre = item('it_verre', 'Maison Verre', 29_800, { state: 'chosen', cancellable_until: '2026-12-09T12:00:00Z', holds_until: '2026-12-13T10:01:00Z' })
let canal = item('it_canal', 'Hôtel du Canal', 24_400)
const flight = item('it_fly', 'London to Paris, 07:40', 18_640, { kind: 'flights', state: 'chosen', from: null, to: null })
const plan = () => ({
  id: 'pl_1',
  agent_id: 'ag_1',
  title: 'Paris for two',
  people: 2,
  status: 'draft',
  created_at: '2026-12-10T09:40:00Z',
  updated_at: today(9, 40),
  days: ['2026-12-11', '2026-12-13'],
  items: [flight, verre, canal],
  totals: [{ currency: 'EUR', total_minor: [flight, verre, canal].filter((i) => i.state === 'chosen').reduce((n, i) => n + (i.price?.amount_minor ?? 0), 0), each_person_minor: 0, items: 2 }].map((t) => ({ ...t, each_person_minor: Math.ceil(t.total_minor / 2) })),
})
const thread = () => [
  { kind: 'message', at: today(9, 36), message: { id: 'm1', author: 'owner', author_id: 'usr_1', body: 'Find this hotel for 11 to 13 December.', created_at: today(9, 36), attachments: [{ id: 'att_1', kind: 'photo', type: 'image/jpeg', bytes: 2048 }] } },
  { kind: 'message', at: today(9, 38), message: { id: 'm2', author: 'agent', author_id: 'ag_1', body: 'Three stays for those dates.', created_at: today(9, 38) } },
  { kind: 'option', at: today(9, 38), option: { plan_id: 'pl_1', plan_title: 'Paris for two', item: verre } },
  { kind: 'option', at: today(9, 38), option: { plan_id: 'pl_1', plan_title: 'Paris for two', item: canal } },
  { kind: 'plan', at: today(9, 40), plan: plan() },
]

let calls: { call: string; body: unknown }[] = []
let share: { token: string; shows: { prices: boolean; who: boolean } } | null = null

function mockBff() {
  calls = []
  share = null
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path, query] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    const raw = init.body
    calls.push({ call: query ? `${call}?${query}` : call, body: raw instanceof Uint8Array ? raw : raw ? JSON.parse(String(raw)) : undefined })
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/workspace/name':
        return json({ id: 'ws_1', name: 'Maya Lind' })
      case 'GET /api/workspace/account':
        return json({ account_type: 'personal', money_kind: 'fiat' })
      case 'GET /api/workspace/areas':
        return json({ areas: [] })
      case 'GET /api/agents':
        return json({ workspace_balance_ulxc: 0, allocated_ulxc: 0, unallocated_ulxc: 0, spent_ulxc: 0, agents: [juno] })
      case 'GET /api/agents/approvals':
        return json({ approvals: [] })
      case 'GET /api/agents/ag_1/summary':
        return json({ as_of: '2026-12-13T10:00:00Z', agent: juno, month: { start: '2026-12-01T00:00:00Z', end: '2027-01-01T00:00:00Z', spent_ulxc: 0, forecast_ulxc: 0, monthly_limit_ulxc: 0 }, approvals: [], card: { status: 'none' }, currency_accounts: [] })
      case 'GET /api/agents/ag_1/rules':
        return json({ currency: 'EUR', approval_above_minor: 25_000, max_per_request_ulxc: 0, daily_limit_ulxc: 0, monthly_limit_ulxc: 0, approval_above_ulxc: 0, allowed_models: null, allowed_providers: null, active_from: '', active_until: '', timezone: 'UTC' })
      case 'GET /api/agents/ag_1/thread':
        return json({ agent_id: 'ag_1', items: thread(), read_at: null })
      case 'POST /api/agents/ag_1/read':
        return json({ agent_id: 'ag_1', read_at: new Date().toISOString() })
      case 'POST /api/agents/ag_1/attachments':
        return json({ id: 'att_9', kind: 'photo', type: 'image/jpeg', bytes: (raw as Uint8Array).length }, 201)
      case 'POST /api/agents/ag_1/messages': {
        const b = JSON.parse(String(raw)) as { body: string }
        return json({ id: 'm9', author: 'owner', author_id: 'usr_1', body: b.body, created_at: today(9, 50) }, 201)
      }
      case 'GET /api/plans':
        return json({ plans: [plan()] })
      case 'PATCH /api/plans/pl_1/items/it_canal':
      case 'PATCH /api/plans/pl_1/items/it_verre': {
        const state = (JSON.parse(String(raw)) as { state: string }).state
        if (path.endsWith('it_canal')) canal = { ...canal, state }
        else verre = { ...verre, state }
        return json(plan())
      }
      case 'GET /api/plans/pl_1/compare':
        return json({ plan_id: 'pl_1', a: verre, b: canal, cheaper: 'b', difference_minor: 5_400 })
      case 'GET /api/plans/pl_1/shares':
        return json({ share })
      case 'POST /api/plans/pl_1/shares':
        share = { token: 'k7m2tokentokentokenq4', shows: JSON.parse(String(raw)) as { prices: boolean; who: boolean } }
        return json({ id: 'sh_1', plan_id: 'pl_1', ...share, created_at: today(9, 46), updated_at: today(9, 46) }, 201)
      case 'DELETE /api/plans/pl_1/shares':
        share = null
        return new Response(null, { status: 204 })
      case 'GET /api/chats':
        return json({ chats: [{ kind: 'agent', id: 'ag_1', name: 'Juno', state: 'active', line: 'message', author: 'agent', preview: 'Three stays for those dates.', at: today(9, 38), waiting: 0, unread: 0 }] })
      case 'GET /api/money/payment-requests':
        return json({ requests: [] })
      case 'GET /api/money/accounts':
        return json({ accounts: [] })
      case 'GET /api/money/devices':
        return json({ devices: [] })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
}

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  verre = item('it_verre', 'Maison Verre', 29_800, { state: 'chosen', cancellable_until: '2026-12-09T12:00:00Z', holds_until: '2026-12-13T10:01:00Z' })
  canal = item('it_canal', 'Hôtel du Canal', 24_400)
  mockBff()
})

const openChat = async () => {
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  await screen.findByTestId('plan-card')
}
const patches = () => calls.filter((c) => c.call.startsWith('PATCH ')).map((c) => [c.call, c.body])

test('a photo leaves the phone without its EXIF and GPS; the picture itself is untouched', () => {
  expect([...withoutMetadata(PHOTO)]).toEqual([0xff, 0xd8, ...DQT, ...SCAN])
  // A PNG loses its eXIf and text chunks and keeps the rest.
  const chunk = (type: string, data: number[]) => [0, 0, 0, data.length, ...[...type].map((ch) => ch.charCodeAt(0)), ...data, 1, 2, 3, 4]
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const png = new Uint8Array([...sig, ...chunk('IHDR', [9]), ...chunk('eXIf', [7, 7]), ...chunk('tEXt', [6]), ...chunk('IDAT', [5]), ...chunk('IEND', [])])
  expect([...withoutMetadata(png)]).toEqual([...sig, ...chunk('IHDR', [9]), ...chunk('IDAT', [5]), ...chunk('IEND', [])])
})

test('the options are solid cards cheapest first with their full price, terms and service, and the line under them; the agent’s words stay bubbles', async () => {
  await openChat()
  const strip = within(screen.getByTestId('option-strip'))
  expect(strip.getAllByTestId('option-title').map((t) => t.props.children)).toEqual(['Hôtel du Canal', 'Maison Verre'])
  expect(strip.getAllByTestId('option-price').map((t) => t.props.children)).toEqual(['€244.00', '€298.00'])
  expect(strip.getAllByText('2 nights, taxes and fees in')).toHaveLength(2)
  expect(strip.getAllByTestId('option-cancel').map((t) => t.props.children)).toEqual(['No refund', 'Free to cancel until 9 Dec'])
  expect(strip.getAllByTestId('option-source').map((t) => t.props.children)).toEqual(['Harbour Trips', 'Harbour Trips'])
  expect(strip.getByTestId('in-the-plan')).toBeTruthy()
  expect(screen.getByText(STRIP_LINE)).toBeTruthy()
  expect(within(screen.getByTestId('thread-bubble-agent')).queryByText('€298.00')).toBeNull()
  // The owner's photo rides in its bubble, read with the session.
  const photo = within(screen.getByTestId('thread-bubble-owner')).getByTestId('bubble-photo')
  expect(photo.props.source).toEqual([expect.objectContaining({ uri: 'https://bff.test/api/agents/ag_1/attachments/att_1/file', headers: { Authorization: 'Bearer session-1' } })])
})

test('choosing an option puts it in the plan and the other back, once for a double press, and the plan is read again', async () => {
  await openChat()
  expect(within(screen.getByTestId('plan-card')).getByTestId('plan-total').props.children).toBe('€484.40')
  const choose = screen.getByRole('button', { name: 'Choose Hôtel du Canal' })
  // A double press, both before the first answer: one choice is sent.
  await act(async () => {
    fireEvent.press(choose)
    fireEvent.press(choose)
  })
  await waitFor(() => expect(within(screen.getByTestId('plan-card')).getByTestId('plan-total').props.children).toBe('€430.40'))
  expect(patches()).toEqual([
    ['PATCH /api/plans/pl_1/items/it_canal', { state: 'chosen' }],
    ['PATCH /api/plans/pl_1/items/it_verre', { state: 'option' }],
  ])
})

test('the plan card: Plan and Not booked yet, its dates and people, each day with its items, the total, each person, how long prices hold', async () => {
  await openChat()
  const card = within(screen.getByTestId('plan-card'))
  expect(card.getByText('PLAN')).toBeTruthy()
  expect(card.getByText('Not booked yet')).toBeTruthy()
  expect(card.getByText('Paris for two')).toBeTruthy()
  expect(card.getByText('Fri 11 to Sun 13 Dec · 2 people')).toBeTruthy()
  expect(card.getByText('FRI 11 DEC')).toBeTruthy()
  expect(card.getAllByTestId('plan-item')).toHaveLength(2)
  expect(card.getByText('Harbour Trips · free to cancel until 9 Dec')).toBeTruthy()
  expect(card.getByText('Total, taxes and fees in')).toBeTruthy()
  expect(card.getByTestId('plan-each').props.children).toBe('€242.20')
  expect(card.getByText(/^These prices hold until \d\d:\d\d\.$/)).toBeTruthy()
  expect(card.getByRole('button', { name: 'Share this plan' })).toBeTruthy()
})

test('the + sheet says who sees what is added and never to add a passport; a photo goes without its EXIF and rides with the next message, with a link', async () => {
  await openChat()
  await fireEvent.press(screen.getByRole('button', { name: 'Add to this chat' }))
  let sheet = within(await screen.findByTestId('add-sheet'))
  expect(sheet.getByText(addFirstLine('Juno'))).toBeTruthy()
  expect(sheet.getByText(addLastLine('Juno'))).toBeTruthy()
  await fireEvent.press(sheet.getByRole('button', { name: 'A photo or a screenshot' }))
  await waitFor(() => expect(calls.some((c) => c.call === 'POST /api/agents/ag_1/attachments')).toBe(true))
  const sent = calls.find((c) => c.call === 'POST /api/agents/ag_1/attachments')?.body as Uint8Array
  expect([...sent]).toEqual([0xff, 0xd8, ...DQT, ...SCAN])
  expect(await screen.findByText('IMG_0001.jpg')).toBeTruthy()

  await fireEvent.press(screen.getByRole('button', { name: 'Add to this chat' }))
  sheet = within(await screen.findByTestId('add-sheet'))
  await fireEvent.press(sheet.getByRole('button', { name: 'A link' }))
  await fireEvent.changeText(sheet.getByLabelText('The link'), 'https://harbour.example/maison-verre')
  await fireEvent.press(sheet.getByRole('button', { name: 'Add' }))
  expect(await screen.findByText('https://harbour.example/maison-verre')).toBeTruthy()

  // With nothing written, what was added is enough to send.
  await fireEvent.press(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(calls.filter((c) => c.call === 'POST /api/agents/ag_1/messages').map((c) => c.body)).toEqual([{ body: '', attachments: ['att_9'], links: ['https://harbour.example/maison-verre'] }]))
  await waitFor(() => expect(screen.queryByTestId('added')).toBeNull())
})

test('an option in full: its price, what you pay, the terms, whose prices they are; Put in the plan, Shortlist, and Ask Juno for', async () => {
  await openChat()
  await fireEvent.press(screen.getByRole('link', { name: 'Hôtel du Canal, in full' }))
  const full = within(await screen.findByTestId('option-full'))
  expect(screen.getByText('A stay')).toBeTruthy()
  expect(full.getByTestId('option-full-price').props.children).toBe('€244.00')
  expect(full.getByText('What you pay')).toBeTruthy()
  expect(full.getByText('The terms')).toBeTruthy()
  expect(full.getByText('No refund')).toBeTruthy()
  expect(full.getByText('From Harbour Trips')).toBeTruthy()
  expect(full.getByText('Prices and terms are theirs. Talyvor adds nothing to the price')).toBeTruthy()

  await fireEvent.press(full.getByRole('button', { name: 'Shortlist' }))
  await waitFor(() => expect(patches()).toEqual([['PATCH /api/plans/pl_1/items/it_canal', { state: 'shortlisted' }]]))
  await fireEvent.press(await screen.findByRole('button', { name: 'Put in the plan' }))
  await waitFor(() => expect(patches().slice(1)).toEqual([
    ['PATCH /api/plans/pl_1/items/it_canal', { state: 'chosen' }],
    ['PATCH /api/plans/pl_1/items/it_verre', { state: 'option' }],
  ]))
  expect(await screen.findByTestId('in-the-plan')).toBeTruthy()

  await fireEvent.press(screen.getByRole('button', { name: 'Ask Juno for cheaper' }))
  await waitFor(() => expect(screen).toHavePathname('/chats/ag_1'))
  expect(await screen.findByDisplayValue('Find me something cheaper than Hôtel du Canal.')).toBeTruthy()
})

test('two side by side: the one in the plan ringed, a tick on the better value, and Choose changes the plan', async () => {
  await renderRouter('./src/app', { initialUrl: '/plans/pl_1/compare?a=it_verre' })
  const cmp = within(await screen.findByTestId('compare'))
  expect(cmp.getAllByTestId('compare-card')).toHaveLength(2)
  expect(calls.some((c) => c.call === 'GET /api/plans/pl_1/compare?a=it_verre&b=it_canal')).toBe(true)
  const [total, cancelling, from] = cmp.getAllByTestId('compare-fact')
  expect(within(total).getByTestId('compare-better')).toHaveTextContent('€244.00')
  expect(within(cancelling).getByTestId('compare-better')).toHaveTextContent('Free until 9 Dec')
  expect(within(from).queryByTestId('compare-better')).toBeNull()
  await fireEvent.press(cmp.getByRole('button', { name: 'Choose Hôtel du Canal' }))
  await waitFor(() => expect(patches()).toEqual([
    ['PATCH /api/plans/pl_1/items/it_canal', { state: 'chosen' }],
    ['PATCH /api/plans/pl_1/items/it_verre', { state: 'option' }],
  ]))
})

test('the share sheet: In Talyvor waits for a group (a person needs this phone’s encrypted chats); Share a link switches the link on with Prices and hands it to the phone’s share sheet; See the page opens it; the link goes off', async () => {
  const shared = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined })
  const WebBrowser = jest.requireMock('expo-web-browser') as { openBrowserAsync: jest.Mock }
  await openChat()
  await fireEvent.press(screen.getByRole('button', { name: 'Share this plan' }))
  const sheet = within(await screen.findByTestId('plan-share-sheet'))
  expect(sheet.getByText('Paris for two')).toBeTruthy()
  expect(sheet.getByTestId('plan-share-preview-line')).toHaveTextContent('Fri 11 to Sun 13 Dec · 2 items')
  expect(sheet.getByText('A group gets a live card once plans in a group open.')).toBeTruthy()
  expect(sheet.queryByTestId('plan-share-person')).toBeNull()
  expect(sheet.getByText('Not yet')).toBeTruthy()
  expect(sheet.getByText(NEVER_LINE)).toBeTruthy()
  expect(sheet.getByRole('button', { name: 'See the page' }).props.accessibilityState.disabled).toBe(true)

  await waitFor(() => expect(sheet.getByRole('button', { name: 'Share a link' }).props.accessibilityState.disabled).toBe(false))
  await fireEvent.press(sheet.getByRole('button', { name: 'Share a link' }))
  await waitFor(() => expect(shared).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://bff.test/plan/k7m2tokentokentokenq4' })))
  expect(calls.filter((c) => c.call === 'POST /api/plans/pl_1/shares').map((c) => c.body)).toEqual([{ prices: true, who: false }])

  await fireEvent.press(await sheet.findByRole('button', { name: 'See the page' }))
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://bff.test/plan/k7m2tokentokentokenq4')

  await fireEvent.press(sheet.getByRole('switch', { name: 'The link is on' }))
  await waitFor(() => expect(calls.some((c) => c.call === 'DELETE /api/plans/pl_1/shares')).toBe(true))
  await waitFor(() => expect(sheet.queryByRole('switch', { name: 'The link is on' })).toBeNull())
})

test('the chat list says "Plan ready: [title]" for a plan newer than the row; a request waiting, an empty or a cancelled plan change nothing (B69.34: a booked one says Booked)', async () => {
  const row = { kind: 'agent' as const, id: 'ag_1', name: 'Juno', line: 'message' as const, preview: 'Hello', at: '2026-12-13T09:00:00Z', waiting: 0, unread: 0 }
  const p = { ...plan(), updated_at: '2026-12-13T09:40:00Z' } as Parameters<typeof withPlans>[1][number]
  expect(withPlans([row], [p])[0]).toEqual(expect.objectContaining({ line: 'plan', preview: 'Plan ready: Paris for two', at: '2026-12-13T09:40:00Z' }))
  expect(withPlans([{ ...row, line: 'request', waiting: 1 }], [p])[0].preview).toBe('Hello')
  expect(withPlans([row], [{ ...p, items: [] }])[0].preview).toBe('Hello')
  expect(withPlans([row], [{ ...p, status: 'cancelled' }])[0].preview).toBe('Hello')
  expect(withPlans([{ ...row, at: '2026-12-13T10:00:00Z' }], [p])[0].preview).toBe('Hello')

  await renderRouter('./src/app', { initialUrl: '/' })
  expect(await screen.findByText('Plan ready: Paris for two')).toBeTruthy()
})

// B57.266 — the same pieces in Pocket, as the chat reference draws them (screens 12, 15 and 16; src/chat3.js and chat4.js).
const MARK = {
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  plane: 'M10.5 4 13 10.8l5.3-1.5a1.9 1.9 0 0 1 1 3.6L7 17.5 3.5 14.5l2-.6 2 1.3 3-.9L6.8 7z',
  bed: 'M3.5 18.5v-11M3.5 14.5h17v4M20.5 14.5v-2a3 3 0 0 0-3-3H10v5',
  tag: 'M4 12.5V5a1 1 0 0 1 1-1h7.5L20 11.5 12.5 19zM8.5 8.5h.01',
  users: 'M2.5 19.5c.8-3 3.3-4.7 6.5-4.7s5.7 1.7 6.5 4.7M16 5.2a3.5 3.5 0 0 1 0 6.6M18.2 15.2c1.7.7 2.8 2.2 3.3 4.3',
  heart: 'M12 19.5s-7-4.3-7-9.3A3.7 3.7 0 0 1 12 8a3.7 3.7 0 0 1 7 2.2c0 5-7 9.3-7 9.3z',
  swap: 'M4 8h14l-3.5-3.5M20 16H6l3.5 3.5',
}
type Host = ReturnType<typeof screen.getByTestId>
/** How many of a mark are drawn inside an element: its path, counted once on the host. */
type Node = { props?: Record<string, unknown>; children?: readonly (Node | string)[] | null }
const marks = (el: Host, d: string): number => {
  const count = (n: Node | string): number => (typeof n === 'string' ? 0 : (n.props?.d === d ? 1 : 0) + (n.children ?? []).reduce((k: number, ch) => k + count(ch), 0))
  return count(el as unknown as Node)
}

test('in Pocket: the + sheet, the option cards, the plan card, an option in full and the share sheet are drawn as the reference draws them', async () => {
  await openChat()
  // The option cards' service wears the link mark; the plan's items their kind's mark in a round tile.
  expect(marks(screen.getByTestId('option-strip'), MARK.link)).toBe(2)
  const card = screen.getByTestId('plan-card')
  expect([marks(card, MARK.plane), marks(card, MARK.bed)]).toEqual([1, 1])

  // The + sheet: Sandbox by its title, the three rows in one card with the reference's lines, and Not now.
  await fireEvent.press(screen.getByRole('button', { name: 'Add to this chat' }))
  const add = within(await screen.findByTestId('add-sheet'))
  expect(add.getByTestId(/^money-label-/)).toBeTruthy()
  const rows = add.getByTestId('add-rows')
  expect(['Juno finds the place in it', 'A booking, a programme, a list', 'A place, an event, a listing'].map((l) => !!within(rows).queryByText(l))).toEqual([true, true, true])
  expect(marks(rows, MARK.link)).toBe(1)
  await fireEvent.press(add.getByRole('button', { name: 'Not now' }))
  await waitFor(() => expect(screen.queryByTestId('add-sheet')).toBeNull())

  // The share sheet: Sandbox by its title, and Prices and Who is going with their tiles.
  await fireEvent.press(screen.getByRole('button', { name: 'Share this plan' }))
  const shareEl = await screen.findByTestId('plan-share-sheet')
  const sheet = within(shareEl)
  expect(sheet.getByTestId(/^money-label-/)).toBeTruthy()
  expect([marks(shareEl, MARK.tag), marks(shareEl, MARK.users)]).toEqual([1, 1])
  await fireEvent.press(sheet.getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(screen.queryByTestId('plan-share-sheet')).toBeNull())

  // An option in full: the bar's back is the mark alone, the service is its initials' tile, and Compare, Share and
  // Shortlist wear the reference's marks.
  await fireEvent.press(screen.getByRole('link', { name: 'Hôtel du Canal, in full' }))
  const fullEl = await screen.findByTestId('option-full')
  const full = within(fullEl)
  expect(screen.queryByText('Back')).toBeNull()
  expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
  expect(within(full.getByTestId('option-theirs')).getByText('HT')).toBeTruthy()
  expect([marks(fullEl, MARK.swap), marks(fullEl, MARK.heart)]).toEqual([1, 1])
})
