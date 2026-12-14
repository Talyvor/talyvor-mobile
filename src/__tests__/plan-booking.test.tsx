import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import type { ChatRow, Plan, PlanItem, PlanShown } from '@talyvor/bff-client'

import { planParts, planVoided } from '../plan-booking'
import { withPlans } from '../plan-services'

// B69.34 — book a plan or a part of it with one Face ID yes, in an agent's chat on the phone (talyvor-chat CHAT-DESIGN.md
// section 9, screen 12 from the request on, and section 10's three parts), as the web's B69.32. The request is today's
// request card with the plan's words, read from Lens's approval (B69.9); Approve signs Lens's challenge with this phone's
// key after Face ID and sends exactly the body today's approval sheet sends, and nothing else; a higher price voids the
// card; a double tap books once; Decline goes unsigned. With no protected service, the Trip protection card names the
// three parts with their prices, and choosing one puts its ask in the message box.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('expo-crypto', () => ({ randomUUID: () => 'uuid-1' }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
jest.mock('../components/agent-thread', () => ({ ...jest.requireActual('../components/agent-thread'), REPLY_POLL_MS: 50 }))
const mockPhone = { reasons: [] as string[] }
jest.mock('../../modules/talyvor-keys', () => ({
  isAvailable: () => true,
  sign: async (_: string, message: string, reason: string) => {
    mockPhone.reasons.push(reason)
    return `signed:${message}`
  },
  deleteKey: async () => undefined,
}))


const juno = { id: 'ag_1', name: 'Juno', description: 'Books and pays for trips', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z', fiat_currency: 'EUR', wallet_kind: 'fiat' }
const at = (days: number, h: number, m: number) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}
const ends = at(1, 9, 17)
const holds = new Date(Date.now() + 60 * 60_000)
const holdsLine = `Prices hold until ${String(holds.getHours()).padStart(2, '0')}:${String(holds.getMinutes()).padStart(2, '0')}`

const item = (id: string, kind: string, title: string, minor: number | null, source: string, state: PlanItem['state'] = 'chosen'): PlanItem => ({
  id,
  service: 'sandbox',
  ref: `test_${id}`,
  kind,
  day: '2026-12-19',
  title,
  where: 'Paris',
  price: minor === null ? null : { amount_minor: minor, currency: 'EUR' },
  holds_until: holds.toISOString(),
  source,
  test: true,
  state,
  added_at: at(0, 9, 10),
})
const QUARTET = item('it_quartet', 'events', 'Quartet at the Salle', 4500, 'Orbit Tickets')
const BISTRO = item('it_bistro', 'tables', 'Bistro Lune', null, 'Lune Tables')
const NIGHT: Plan = {
  id: 'pl_night',
  agent_id: 'ag_1',
  title: 'Night out',
  people: 1,
  status: 'draft',
  created_at: at(0, 9, 5),
  updated_at: at(0, 9, 30),
  days: ['2026-12-19'],
  items: [QUARTET, BISTRO],
  totals: [{ currency: 'EUR', total_minor: 4500, each_person_minor: 4500, items: 2 }],
}
const SHOWN: PlanShown = {
  plan_id: 'pl_night',
  title: 'Night out',
  items: [
    { item_id: 'it_quartet', service: 'sandbox', ref: 'test_it_quartet', kind: 'events', day: '2026-12-19', title: 'Quartet at the Salle', amount_minor: 4500, currency: 'EUR' },
    { item_id: 'it_bistro', service: 'sandbox', ref: 'test_it_bistro', kind: 'tables', day: '2026-12-19', title: 'Bistro Lune', amount_minor: 0 },
  ],
  currency: 'EUR',
  total_minor: 4500,
  digest: 'a'.repeat(64),
}
const PLAN_PAYEE = { kind: 'merchant', id: 'plan:pl_night', name: 'Sandbox test service' }
const request = (id: string, minor: number) => ({
  kind: 'request',
  at: at(0, 9, 40),
  request: { approval_id: id, amount: { minor, currency: 'EUR' }, payee: PLAN_PAYEE, rule: 'approval_above', asks_above: { minor: 2000, currency: 'EUR' }, left_this_month_after: { minor: 45_500, currency: 'EUR' }, expires_at: ends },
})
const approval = (id: string, plan: PlanShown, status = 'pending') => ({
  id,
  agent_id: 'ag_1',
  amount_ulxc: 0,
  model: '',
  status,
  created_at: at(0, 9, 40),
  expires_at: ends,
  payee: PLAN_PAYEE,
  memo: `EUR ${(plan.total_minor / 100).toFixed(2)} to book ${plan.title} · 2 bookings`,
  paid_from: { kind: 'account', account_id: 'acc_j_eur', name: 'Juno’s euro account', currency: 'EUR', amount_minor: plan.total_minor, balance_minor: 60_000 },
  plan,
})
const planItem = (p: Plan) => ({ kind: 'plan', at: at(0, 9, 5), about: p.id, plan: p })

let calls: { call: string; body: unknown }[] = []

/** The BFF: Juno's chat with `items`, Lens's `plans` and the pending `approvals`; `deny403` refuses an unsigned decline as
 * Lens does once the workspace holds a key; `slow` holds Lens's answer to a decision until it is let go. */
function mockBff({ items = [planItem(NIGHT), request('apr_plan', 4500)], plans = [NIGHT], approvals = [approval('apr_plan', SHOWN)], deny403, slow }: { items?: unknown[]; plans?: Plan[]; approvals?: unknown[]; deny403?: boolean; slow?: Promise<void> } = {}) {
  calls = []
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    calls.push({ call, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const decide = /^POST \/api\/agents\/approvals\/(\w+)\/(approve|deny)$/.exec(call)
    if (decide) {
      await slow
      if (decide[2] === 'deny' && deny403 && !init.body) return json({ error: 'sign this decision' }, 403)
      return json({ ...approval(decide[1], SHOWN, decide[2] === 'approve' ? 'approved' : 'denied'), decided_at: at(0, 9, 41) })
    }
    const challenge = /^POST \/api\/agents\/approvals\/(\w+)\/challenge$/.exec(call)
    if (challenge) return json({ challenge: `ch_${challenge[1]}` })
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
        return json({ approvals })
      case 'GET /api/plans':
        return json({ plans })
      case 'GET /api/agents/ag_1/summary':
        return json({
          as_of: '2026-11-16T10:00:00Z',
          agent: juno,
          month: { start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z', spent_ulxc: 0, forecast_ulxc: 0, monthly_limit_ulxc: 0 },
          approvals: [],
          card: { status: 'none' },
          currency_accounts: [{ id: 'acc_j_eur', agent_id: 'ag_1', currency: 'EUR', purpose: 'agent', status: 'open', name: 'Juno · EUR', balance_minor: 60_000, test_minor: 0, live_minor: 60_000 }],
        })
      case 'GET /api/agents/ag_1/rules':
        return json({ currency: 'EUR', approval_above_minor: 2000, max_per_request_ulxc: 0, daily_limit_ulxc: 0, monthly_limit_ulxc: 0, approval_above_ulxc: 0, allowed_models: null, allowed_providers: null, active_from: '', active_until: '', timezone: 'UTC' })
      case 'GET /api/agents/ag_1/thread':
        return json({ agent_id: 'ag_1', items, read_at: null })
      case 'POST /api/agents/ag_1/read':
        return json({ agent_id: 'ag_1', read_at: new Date().toISOString() })
      case 'GET /api/money/accounts':
        return json({ accounts: [] })
      case 'GET /api/lxc/topup-options':
        return json({ usd_per_lxc: 0.1 })
      case 'GET /api/money/devices':
        return json({ devices: [] })
      case 'GET /api/money/payment-requests':
        return json({ requests: [] })
      case 'GET /api/agents/keys/enrolments':
        return json({ enrolments: [] })
      case 'GET /api/wallets/capabilities':
        return json({ capabilities: ['payments_out'].map((capability) => ({ capability, name: capability, class: 'GREEN', real_money: false, label: 'sandbox' })) })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
}

/** Every write the chat made, but marking it read: what a decision sent to Lens. */
const writes = () => calls.filter((c) => !c.call.startsWith('GET ') && c.call !== 'POST /api/agents/ag_1/read')

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockStore.set('talyvor.device-key', 'dk_1')
  mockStore.set('talyvor.device-workspace', 'ws_1')
  mockPhone.reasons = []
})

/** Opens Juno's chat and waits for the plan's request card with its buttons. */
const openChat = async () => {
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  const card = within(await screen.findByTestId('thread-request-card'))
  await card.findByRole('button', { name: 'Approve' })
  return card
}

describe('the request to book a plan', () => {
  test('is today’s request card with the plan’s words, read from Lens’s approval', async () => {
    mockBff()
    const c = await openChat()
    expect(c.getByText('Needs your yes')).toBeTruthy()
    expect(c.getByTestId('request-holds').props.children).toBe(holdsLine)
    expect(c.getByText('Juno wants to book this plan')).toBeTruthy()
    expect(c.getByText('€45.00')).toBeTruthy()
    // The plan's title and its bookings from what Lens signs: never the payee's name or the agent's memo.
    expect(c.getByLabelText('to Night out · 2 bookings')).toBeTruthy()
    expect(c.queryByText(/Sandbox test service/)).toBeNull()
    expect(c.getByLabelText('Why it’s asking: Above its €20.00 limit')).toBeTruthy()
    expect(c.getByLabelText('Left this month after: €455.00')).toBeTruthy()
    expect(c.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['Decline', 'Approve'])
    expect(c.getByText('Face ID confirms it. This approves this plan only.')).toBeTruthy()
  })

  test('Approve sends exactly today’s signed body over Lens’s challenge for the plan, and nothing else', async () => {
    mockBff()
    const c = await openChat()
    await fireEvent.press(c.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(writes()).toHaveLength(2))
    expect(writes()).toEqual([
      { call: 'POST /api/agents/approvals/apr_plan/challenge', body: undefined },
      { call: 'POST /api/agents/approvals/apr_plan/approve', body: { assertion: { device_id: 'dk_1', challenge: 'ch_apr_plan', signature: 'signed:talyvor-device-v1:ch_apr_plan' } } },
    ])
    // Face ID shows what today's sheet shows: the amount and the agent.
    expect(mockPhone.reasons).toEqual(['Approve €45.00 for Juno'])
    const decision = within(await screen.findByTestId('thread-decision'))
    expect(decision.getByText('APPROVED BY YOU')).toBeTruthy()
    expect(decision.getByText(/^€45\.00 to Night out · /)).toBeTruthy()
  })

  test('a double tap books once', async () => {
    let go = () => undefined as void
    mockBff({ slow: new Promise<void>((r) => (go = r)) })
    const c = await openChat()
    const approve = c.getByRole('button', { name: 'Approve' })
    await act(async () => {
      fireEvent.press(approve)
      fireEvent.press(approve)
    })
    await waitFor(() => expect(writes().map((x) => x.call)).toContain('POST /api/agents/approvals/apr_plan/approve'))
    await fireEvent.press(c.getByRole('button', { name: 'Approve' }))
    await act(async () => go())
    await screen.findByTestId('thread-decision')
    expect(writes().map((x) => x.call)).toEqual(['POST /api/agents/approvals/apr_plan/challenge', 'POST /api/agents/approvals/apr_plan/approve'])
    expect(mockPhone.reasons).toHaveLength(1)
  })

  test('a higher price voids the card, and the new request is the one to answer', async () => {
    const dearer: Plan = { ...NIGHT, items: [{ ...QUARTET, price: { amount_minor: 5200, currency: 'EUR' } }, BISTRO] }
    const newShown: PlanShown = { ...SHOWN, items: [{ ...SHOWN.items![0], amount_minor: 5200 }, SHOWN.items![1]], total_minor: 5200, digest: 'b'.repeat(64) }
    mockBff({ items: [planItem(dearer), request('apr_plan', 4500), request('apr_new', 5200)], plans: [dearer], approvals: [approval('apr_new', newShown), approval('apr_plan', SHOWN)] })
    await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
    await screen.findByTestId('thread-request-voided')
    const [old, fresh] = screen.getAllByTestId('thread-request-card')
    expect(within(old).getByTestId('thread-request-voided').props.children).toBe(
      'The plan changed after Juno asked, so this request no longer stands and nothing was booked. Juno asks again with the new plan.',
    )
    expect(within(old).queryAllByRole('button')).toHaveLength(0)
    expect(within(fresh).queryByTestId('thread-request-voided')).toBeNull()
    expect(within(fresh).getByText('€52.00')).toBeTruthy()
    expect(within(fresh).getByRole('button', { name: 'Approve' })).toBeTruthy()
  })

  test('judges a plan approval void as Lens’s planCover does', () => {
    expect(planVoided(SHOWN, NIGHT)).toBe(false)
    expect(planVoided(SHOWN, { ...NIGHT, items: [{ ...QUARTET, price: { amount_minor: 4000, currency: 'EUR' } }, BISTRO] })).toBe(false)
    expect(planVoided(SHOWN, { ...NIGHT, items: [{ ...QUARTET, price: { amount_minor: 4501, currency: 'EUR' } }, BISTRO] })).toBe(true)
    expect(planVoided(SHOWN, { ...NIGHT, items: [QUARTET, BISTRO, item('it_more', 'events', 'Late show', 1000, 'Orbit Tickets')] })).toBe(true)
    expect(planVoided(SHOWN, { ...NIGHT, items: [QUARTET] })).toBe(true)
    expect(planVoided(SHOWN, { ...NIGHT, items: [{ ...QUARTET, day: '2026-12-20' }, BISTRO] })).toBe(true)
    expect(planVoided(SHOWN, { ...NIGHT, status: 'cancelled' })).toBe(true)
    expect(planVoided(SHOWN, undefined)).toBe(true)
  })

  test('Decline is unsigned: no challenge, no Face ID, no assertion', async () => {
    mockBff()
    const c = await openChat()
    await fireEvent.press(c.getByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(writes()).toEqual([{ call: 'POST /api/agents/approvals/apr_plan/deny', body: undefined }]))
    expect(mockPhone.reasons).toEqual([])
    const decision = within(await screen.findByTestId('thread-decision'))
    expect(decision.getByText('DECLINED BY YOU')).toBeTruthy()
  })

  test('when Lens takes a decline only signed, it is signed as today’s sheet signs it', async () => {
    mockBff({ deny403: true })
    const c = await openChat()
    await fireEvent.press(c.getByRole('button', { name: 'Decline' }))
    await screen.findByTestId('thread-decision')
    expect(writes().map((x) => x.call)).toEqual(['POST /api/agents/approvals/apr_plan/deny', 'POST /api/agents/approvals/apr_plan/challenge', 'POST /api/agents/approvals/apr_plan/deny'])
    expect(writes()[2].body).toEqual({ assertion: { device_id: 'dk_1', challenge: 'ch_apr_plan', signature: 'signed:talyvor-device-v1:ch_apr_plan' } })
  })
})

describe('with no protected service: the three parts', () => {
  const STAY = item('it_stay', 'stays', 'Maison Verre', 29_800, 'Harbour Stays')
  const FLY = item('it_fly', 'flights', 'London to Paris and back', 18_640, 'Skyline Air')
  const TABLE = item('it_table', 'tables', 'Chez Lune', null, 'Lune Tables')
  const TRIP: Plan = { ...NIGHT, id: 'pl_trip', title: 'Paris for two', items: [STAY, FLY, QUARTET, TABLE] }

  test('names the stay, the flights, and the tickets and the table, each with its price', () => {
    expect(planParts(TRIP).map((p) => [p.label, p.total?.minor ?? null])).toEqual([
      ['The stay', 29_800],
      ['The flights', 18_640],
      ['The tickets and the table', 4500],
    ])
  })

  test('draws the Trip protection card, and choosing a part puts its ask in the message box', async () => {
    mockBff({ items: [planItem(TRIP)], plans: [TRIP], approvals: [] })
    await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
    const card = within(await screen.findByTestId('trip-protection'))
    expect(card.getByText('TRIP PROTECTION')).toBeTruthy()
    expect(card.getByText('Not connected yet')).toBeTruthy()
    expect(card.getByText('Flights and a stay together wait for a protected service.')).toBeTruthy()
    expect(within(card.getByTestId('plan-part-stay')).getByText('€298.00')).toBeTruthy()
    expect(within(card.getByTestId('plan-part-travel')).getByText('The flights')).toBeTruthy()
    expect(within(card.getByTestId('plan-part-rest')).getByText('The tickets and the table')).toBeTruthy()
    await fireEvent.press(card.getByRole('button', { name: 'Choose the stay' }))
    expect(screen.getByLabelText('Message Juno').props.value).toBe('Book the stay now.')
    // Choosing sends nothing: the owner sends the ask.
    expect(writes()).toEqual([])
  })

  test('a plan booked in part says so on its card, and the rest is yours to book', async () => {
    const part: Plan = { ...TRIP, items: [{ ...STAY, state: 'booked' }, FLY, QUARTET, { ...TABLE, state: 'booked' }] }
    mockBff({ items: [planItem(part)], plans: [part], approvals: [] })
    await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
    const plan = within(await screen.findByTestId('plan-card'))
    expect(plan.getByText('Booked in part')).toBeTruthy()
    // B57.286 — as screen 12 draws it: a booked item keeps its service and its terms, a booked table with nothing to pay
    // says "Booked · no deposit" under its name and "Pay there" for its price, and the plan says what Juno books now.
    expect(plan.getByText('Harbour Stays · no refund')).toBeTruthy()
    expect(plan.getByText('Skyline Air · yours to book')).toBeTruthy()
    expect(plan.getByText('Booked · no deposit')).toBeTruthy()
    expect(plan.getAllByTestId('plan-item-price').map((t) => t.props.children)).toEqual(['€298.00', '€186.40', '€45.00', 'Pay there'])
    expect(within(plan.getByTestId('plan-books-now')).getByText('Juno books now')).toBeTruthy()
    expect(within(plan.getByTestId('plan-books-now')).getByText('€298.00')).toBeTruthy()
    // Once a part is booked the choice is made: the Trip protection card has gone, as the reference's does.
    expect(screen.queryByTestId('trip-protection')).toBeNull()
  })

  test('B57.286: each part on the Trip protection card is one row to press, with no Choose pill, as screen 12 draws it', async () => {
    mockBff({ items: [planItem(TRIP)], plans: [TRIP], approvals: [] })
    await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
    const card = within(await screen.findByTestId('trip-protection'))
    expect(card.queryByText('Choose')).toBeNull()
    const row = within(card.getByRole('button', { name: 'Choose the flights' }))
    expect(row.getByText('The flights')).toBeTruthy()
    expect(row.getByText('London to Paris and back')).toBeTruthy()
    expect(row.getByText('€186.40')).toBeTruthy()
    await fireEvent.press(card.getByRole('button', { name: 'Choose the flights' }))
    expect(card.getByRole('button', { name: 'Choose the flights' }).props.accessibilityState).toMatchObject({ selected: true })
    expect(screen.getByLabelText('Message Juno').props.value).toBe('Book the flights now.')
  })

  test('B57.286: after booking, the booked option says Booked and the others Not chosen, none a button', async () => {
    const CANAL = item('it_canal', 'stays', 'Hôtel du Canal', 24_400, 'Harbour Stays', 'option')
    const booked: Plan = { ...TRIP, items: [{ ...STAY, state: 'booked' }, CANAL, FLY, QUARTET, TABLE] }
    const option = (it: PlanItem) => ({ kind: 'option', at: at(0, 9, 4), option: { plan_id: booked.id, plan_title: booked.title, item: it } })
    mockBff({ items: [option(CANAL), option({ ...STAY, state: 'booked' }), planItem(booked)], plans: [booked], approvals: [] })
    await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
    const strip = within(await screen.findByTestId('option-strip'))
    expect(strip.getByTestId('option-booked')).toBeTruthy()
    expect(strip.getByText('Booked')).toBeTruthy()
    expect(strip.getByText('Not chosen')).toBeTruthy()
    expect(strip.queryByRole('button', { name: 'Choose Hôtel du Canal' })).toBeNull()
  })

  test('the chat list says Booked and Booked in part', () => {
    const row = { kind: 'agent', id: 'ag_1', name: 'Juno', line: 'message', preview: 'Hello', at: at(0, 8, 0) } as unknown as ChatRow
    expect(withPlans([row], [{ ...TRIP, status: 'booked' }])[0]).toMatchObject({ line: 'booked', preview: 'Booked: Paris for two' })
    expect(withPlans([row], [{ ...TRIP, items: [{ ...STAY, state: 'booked' }, FLY] }])[0]).toMatchObject({ line: 'booked', preview: 'Booked in part: Paris for two' })
    expect(withPlans([row], [TRIP])[0]).toMatchObject({ line: 'plan', preview: 'Plan ready: Paris for two' })
  })
})
