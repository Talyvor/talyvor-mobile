import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import { changeService, NeedsPhoneKey } from '../agent-services'
import { createBffClient } from '@talyvor/bff-client'

// B69.31 — connect a service and "Its services" on the phone (CHAT-DESIGN.md section 10, screen 14): the solid card in the
// agent's chat, the connect sheet signed with this phone's key ("Connect with Face ID"), the centred line once connected,
// and "Its services" on the agent card with its chips, its manage sheet and "Not yet". Wider is signed; narrower and
// Disconnect apply at once; a double tap sends once; nothing wider is ever sent unsigned.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
const mockSigned: { message: string; reason: string }[] = []
jest.mock('../../modules/talyvor-keys', () => ({
  isAvailable: () => true,
  sign: async (_alias: string, message: string, reason: string) => {
    mockSigned.push({ message, reason })
    return 'sig'
  },
  deleteKey: async () => undefined,
}))

const juno = { id: 'ag_1', name: 'Juno', description: 'Books trips', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z', fiat_currency: 'EUR', wallet_kind: 'fiat' }
const provider = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, kind: 'flights', door: 'talyvor', abilities: ['search', 'book'], mode: 'test', status: 'live', tell_me_when: false, ...extra })
const tramline = provider('svc_tr', 'Tramline Rail')
const harbour = provider('svc_ht', 'Harbour Trips', { kind: 'stays' })
const museums = provider('svc_cm', 'City Museums', { kind: 'events' })
const ferry = provider('svc_bf', 'Blue Ferry', { kind: 'other', status: 'not_yet', abilities: [] })
const conn = (p: ReturnType<typeof provider>, abilities: string[], limit = 30_000) => ({ service: p, abilities, limit_minor: limit, currency: 'EUR', connected_at: '2026-12-13T09:44:00Z' })

let held: ReturnType<typeof conn>[] = []
let calls: { call: string; body: unknown }[] = []
let challenges = 0
/** While set, Lens's answer to a connect waits for it. */
let gate: Promise<void> | null = null

function mockBff() {
  calls = []
  challenges = 0
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://bff.test', '').split('?')[0]
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    calls.push({ call, body: init.body ? JSON.parse(String(init.body)) : undefined })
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
      case 'GET /api/agents/ag_1/thread': {
        const c = held.find((h) => h.service.id === 'svc_tr') ?? null
        return json({
          agent_id: 'ag_1',
          read_at: null,
          items: [
            { kind: 'message', at: '2026-12-13T09:43:00Z', message: { id: 'm1', author: 'owner', author_id: 'usr_1', body: 'Can you book trains too?', created_at: '2026-12-13T09:43:00Z' } },
            { kind: 'message', at: '2026-12-13T09:43:00Z', message: { id: 'm2', author: 'agent', author_id: 'ag_1', body: 'Not yet. Connect it and I can search and book there.', created_at: '2026-12-13T09:43:00Z' } },
            { kind: 'service', at: '2026-12-13T09:43:00Z', service: { id: 'sg_1', service: tramline, connection: c, created_at: '2026-12-13T09:43:00Z' } },
          ],
        })
      }
      case 'POST /api/agents/ag_1/read':
        return json({ agent_id: 'ag_1', read_at: new Date().toISOString() })
      case 'GET /api/services':
        return json({ services: [harbour, museums, tramline, ferry] })
      case 'GET /api/agents/ag_1/services':
        return json({ agent_id: 'ag_1', services: held })
      case 'GET /api/chats':
        return json({ chats: [] })
      case 'GET /api/money/devices':
        return json({ devices: [] })
    }
    const svc = /^(POST|PUT|DELETE) \/api\/agents\/ag_1\/services\/(svc_\w+)\/(challenge|connection)$/.exec(call)
    if (svc) {
      const p = [harbour, museums, tramline, ferry].find((x) => x.id === svc[2])!
      if (svc[3] === 'challenge') return json({ widens: true, challenge: `chal-${++challenges}`, allow_credentials: [] })
      if (svc[1] === 'DELETE') {
        held = held.filter((h) => h.service.id !== p.id)
        return new Response(null, { status: 204 })
      }
      if (gate) await gate
      const b = JSON.parse(String(init.body)) as { abilities: string[]; limit_minor: number }
      const c = conn(p, b.abilities, b.limit_minor)
      held = [...held.filter((h) => h.service.id !== p.id), c]
      return json(c)
    }
    if (call === 'POST /api/services/svc_bf/tell-me-when') return json({ ...ferry, tell_me_when: true })
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
}

const phoneKeyOn = () => {
  mockStore.set('talyvor.device-key', 'dev_1')
  mockStore.set('talyvor.device-workspace', 'ws_1')
}

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockSigned.length = 0
  held = []
  gate = null
  mockBff()
})

const writes = () => calls.filter((c) => /^(POST|PUT|DELETE) \/api\/agents\/ag_1\/services/.test(c.call)).map((c) => [c.call, c.body])

test('in the chat, the service is a solid card from Lens’s record; Connect with Face ID signs exactly that grant, once for a double tap, and the chat then says it is connected', async () => {
  phoneKeyOn()
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  const card = await screen.findByTestId('thread-service')
  expect(within(card).getByText('Tramline Rail')).toBeTruthy()
  expect(within(card).getByText('Flights · Through Talyvor')).toBeTruthy()
  expect(within(card).getByText('Not connected')).toBeTruthy()
  await fireEvent.press(within(card).getByText('See what it asks'))
  const sheet = await screen.findByTestId('svc-connect')
  expect(within(sheet).getByText('Connect Tramline Rail?')).toBeTruthy()
  expect(within(sheet).getByText('Juno can')).toBeTruthy()
  expect(within(sheet).getByText('Always')).toBeTruthy()
  expect(within(sheet).getByText('Tramline Rail gets')).toBeTruthy()
  expect(within(sheet).getByText('Tramline Rail never gets')).toBeTruthy()
  // Change and Cancel can't be given yet, so they are not shown.
  expect(within(sheet).queryByText('Change a booking')).toBeNull()
  const yes = await within(sheet).findByText('Connect with Face ID')
  let go = () => undefined as void
  gate = new Promise<void>((r) => (go = r))
  // Two taps in one moment, then a third while Lens has not answered yet.
  await act(async () => {
    fireEvent.press(yes)
    fireEvent.press(yes)
  })
  await waitFor(() => expect(writes()).toHaveLength(2))
  await fireEvent.press(within(screen.getByTestId('svc-connect')).getByText('Connect with Face ID'))
  await act(async () => go())
  await screen.findByTestId('thread-service-connected')
  expect(writes()).toEqual([
    ['POST /api/agents/ag_1/services/svc_tr/challenge', { abilities: ['search', 'book'], limit_minor: 30_000, currency: 'EUR' }],
    ['PUT /api/agents/ag_1/services/svc_tr/connection', { abilities: ['search', 'book'], limit_minor: 30_000, currency: 'EUR', assertion: { device_id: 'dev_1', challenge: 'chal-1', signature: 'sig' } }],
  ])
  expect(mockSigned).toEqual([{ message: 'talyvor-device-v1:chal-1', reason: 'Connect Tramline Rail for Juno' }])
  expect(screen.getByText(/^You connected Tramline Rail · Search and book · \d\d:\d\d$/)).toBeTruthy()
})

test('with no key on this phone the sheet has no Connect: it says to turn approving on, and nothing is sent', async () => {
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  await fireEvent.press(within(await screen.findByTestId('thread-service')).getByText('See what it asks'))
  const sheet = await screen.findByTestId('svc-connect')
  await within(sheet).findByText('Turn on Approve with Face ID on this phone first.')
  expect(within(sheet).queryByText('Connect with Face ID')).toBeNull()
  expect(writes()).toEqual([])
})

test('nothing wider is ever sent unsigned: with no key here changeService refuses before any call', async () => {
  const client = createBffClient('https://bff.test', () => 'session-1', globalThis.fetch)
  await expect(changeService(client, juno, tramline, null, { abilities: ['search'], limit_minor: 10_000, currency: 'EUR' })).rejects.toBeInstanceOf(NeedsPhoneKey)
  await expect(changeService(client, juno, tramline, conn(tramline, ['search'], 10_000), { abilities: ['search', 'book'], limit_minor: 10_000, currency: 'EUR' })).rejects.toBeInstanceOf(NeedsPhoneKey)
  await expect(changeService(client, juno, tramline, conn(tramline, ['search'], 10_000), { abilities: ['search'], limit_minor: 30_000, currency: 'EUR' })).rejects.toBeInstanceOf(NeedsPhoneKey)
  expect(writes()).toEqual([])
})

test('Its services on the agent card: one chip per state, and Not yet opens why with Tell me when', async () => {
  held = [conn(harbour, ['search', 'book']), conn(museums, ['search'])]
  await renderRouter('./src/app', { initialUrl: '/agent-card/ag_1' })
  const rows = await screen.findAllByTestId('svc-row')
  expect(rows.map((r) => r.props.accessibilityLabel)).toEqual(['Harbour Trips, Search and book', 'City Museums, Search only', 'Tramline Rail, Connect', 'Blue Ferry, Not yet'])
  expect(screen.getByText('Juno can use a service only where it says so here. One tap disconnects.')).toBeTruthy()
  await fireEvent.press(rows[3])
  const soon = await screen.findByTestId('svc-soon')
  expect(within(soon).getByText('Blue Ferry has no door for agents yet. Talyvor only uses a service’s official door, so Juno can’t search or book there.')).toBeTruthy()
  await fireEvent.press(within(soon).getByText('Tell me when'))
  await within(soon).findByText('We tell you when it opens')
})

test('in the manage sheet less applies at once unsigned, more is signed, and Disconnect goes at once', async () => {
  phoneKeyOn()
  held = [conn(harbour, ['search', 'book'], 30_000)]
  await renderRouter('./src/app', { initialUrl: '/agent-card/ag_1' })
  await fireEvent.press((await screen.findAllByTestId('svc-row'))[0])
  let sheet = await screen.findByTestId('svc-manage')
  expect(within(sheet).getByText('More for Juno needs Face ID. Less takes effect at once.')).toBeTruthy()
  // Less: a lower limit, then Book off. No challenge, no signature.
  await fireEvent.press(within(sheet).getByText('€100.00'))
  await waitFor(() => expect(writes()).toHaveLength(1))
  sheet = await screen.findByTestId('svc-manage')
  await waitFor(() => expect(within(sheet).getByRole('radio', { checked: true })).toHaveTextContent('€100.00'))
  await fireEvent.press(within(sheet).getByRole('switch', { name: 'Book' }))
  await waitFor(() => expect(writes()).toHaveLength(2))
  expect(mockSigned).toEqual([])
  // More: a higher limit is signed over its own challenge.
  sheet = await screen.findByTestId('svc-manage')
  await waitFor(() => expect(within(sheet).getByRole('switch', { name: 'Book' })).not.toBeChecked())
  await fireEvent.press(within(sheet).getByText('€600.00'))
  await waitFor(() => expect(writes()).toHaveLength(4))
  await fireEvent.press(within(await screen.findByTestId('svc-manage')).getByTestId('svc-disconnect'))
  await waitFor(() => expect(writes()).toHaveLength(5))
  expect(writes()).toEqual([
    ['PUT /api/agents/ag_1/services/svc_ht/connection', { abilities: ['search', 'book'], limit_minor: 10_000, currency: 'EUR' }],
    ['PUT /api/agents/ag_1/services/svc_ht/connection', { abilities: ['search'], limit_minor: 10_000, currency: 'EUR' }],
    ['POST /api/agents/ag_1/services/svc_ht/challenge', { abilities: ['search'], limit_minor: 60_000, currency: 'EUR' }],
    ['PUT /api/agents/ag_1/services/svc_ht/connection', { abilities: ['search'], limit_minor: 60_000, currency: 'EUR', assertion: { device_id: 'dev_1', challenge: 'chal-1', signature: 'sig' } }],
    ['DELETE /api/agents/ag_1/services/svc_ht/connection', undefined],
  ])
  expect(mockSigned).toEqual([{ message: 'talyvor-device-v1:chal-1', reason: 'Give Juno more at Harbour Trips' }])
})

// B57.274 — screen 14 in Pocket: each service's tile wears an agent colour (a grey one while it is "Not yet"), the chips
// are ink for "Search and book" and plain otherwise, the solid card is the reference's .mcard, the manage sheet's head
// says what the agent holds there and "Not yet" is a sheet with the service's name over it and "Not yet" in its head.

const tileOf = (el: Parameters<typeof within>[0]) => within(el).getByTestId('svc-tile')

test('Pocket: in the chat the card is the reference’s solid card, and the tile is coloured', async () => {
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  const card = await screen.findByTestId('thread-service')
  expect(card).toHaveStyle({ width: 318, borderRadius: 22, paddingTop: 12, paddingHorizontal: 14, paddingBottom: 14, gap: 10 })
  expect(within(card).getByText('Service')).toHaveStyle({ textTransform: 'uppercase' })
  expect(tileOf(card)).toHaveStyle({ width: 42, height: 42, backgroundColor: expect.not.stringMatching(/^#ECEEF2$/i) })
  expect(tileOf(card).props.style.boxShadow).toMatch(/^inset 0 0 0 1\.5px rgba\(/)
})

test('Pocket: Its services draws a coloured tile per live service and a grey one for Not yet, with the reference’s chips', async () => {
  held = [conn(harbour, ['search', 'book']), conn(museums, ['search'])]
  await renderRouter('./src/app', { initialUrl: '/agent-card/ag_1' })
  const rows = await screen.findAllByTestId('svc-row')
  const fills = rows.map((r) => String(tileOf(r).props.style.backgroundColor))
  // A grey has its three channels within a few steps of each other; an agent colour at 18% does not.
  const grey = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return Math.max(r, g, b) - Math.min(r, g, b) <= 6
  }
  expect(fills.map(grey)).toEqual([false, false, false, true]) // Blue Ferry is Not yet
  const chip = (i: number) => within(rows[i]).getByTestId('svc-chip')
  expect(chip(0)).toHaveStyle({ height: 24, backgroundColor: '#111216' })
  expect(within(rows[0]).getByText('Search and book')).toHaveStyle({ fontSize: 12, color: '#FFFFFF' })
  expect(chip(1)).toHaveStyle({ height: 24 })
  expect(chip(1).props.style.backgroundColor).not.toBe('#111216')
  expect(within(rows[3]).getByText('Not yet')).toHaveStyle({ color: '#4A5061' })
})

test('Pocket: the manage sheet’s head says what the agent holds there, and Not yet is a sheet with its name and Close', async () => {
  held = [conn(harbour, ['search', 'book'])]
  await renderRouter('./src/app', { initialUrl: '/agent-card/ag_1' })
  await fireEvent.press((await screen.findAllByTestId('svc-row'))[0])
  const manage = await screen.findByTestId('svc-manage')
  expect(within(manage).getByRole('header', { name: 'Harbour Trips' })).toBeTruthy()
  expect(within(manage).getByTestId('svc-head')).toHaveTextContent('HTSearch and bookStays · Through Talyvor')
  await fireEvent.press(within(manage).getByText('Done'))
  await fireEvent.press((await screen.findAllByTestId('svc-row'))[3])
  const soon = await screen.findByTestId('svc-soon')
  expect(within(soon).getByRole('header', { name: 'Blue Ferry' })).toBeTruthy()
  expect(within(soon).getByTestId('svc-head')).toHaveTextContent(/^BFNot yet/)
  expect(within(soon).getByText('Close')).toBeTruthy()
})
