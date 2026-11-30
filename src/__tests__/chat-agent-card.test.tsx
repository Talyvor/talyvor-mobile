import { fireEvent, renderRouter, screen, within } from 'expo-router/testing-library'

// B68.18 — the agent card on the phone (CHAT-DESIGN.md section 8, screen 3): opened from the agent's name in its chat's
// header; its facts come from Lens's records only (no "Built by" or "Runs on", which Lens doesn't hold); its four limits
// with Change; the three rules; its page, and Pause through today's pause call.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))

const juno = { id: 'ag_1', name: 'Juno', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z', fiat_currency: 'EUR', wallet_kind: 'fiat' }
const account = { id: 'acc_j_eur', agent_id: 'ag_1', currency: 'EUR', purpose: 'agent', status: 'open', name: 'Juno · EUR', balance_minor: 60_000, test_minor: 0, live_minor: 60_000 }
const checked = { level: 'L2', meaning: '', live_level: 'L0', live_meaning: '', checks: [{ level: 'L2', subject: 'person', method: 'test', test: true, status: 'completed', evidence_ref: 'ev_1', verified_name: 'Maya Lind' }] }

let calls: string[] = []

function mockBff({ card = 'active', verification = checked as unknown }: { card?: string; verification?: unknown } = {}) {
  calls = []
  let pausedAt: string | undefined
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    calls.push(call)
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/workspace/name':
        return json({ id: 'ws_1', name: 'Lind household' })
      case 'GET /api/workspace/account':
        return json({ account_type: 'personal', money_kind: 'fiat' })
      case 'GET /api/workspace/areas':
        return json({ areas: [] })
      case 'GET /api/verification':
        return verification ? json(verification) : json({ error: 'no' }, 500)
      case 'GET /api/agents/ag_1/summary':
        return json({
          as_of: '2026-11-16T10:00:00Z',
          agent: { ...juno, paused_at: pausedAt },
          month: { start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z', spent_ulxc: 0, forecast_ulxc: 0, monthly_limit_ulxc: 0 },
          approvals: [],
          card: { status: card },
          currency_accounts: [account],
        })
      case 'GET /api/agents/ag_1/rules':
        return json({
          currency: 'EUR',
          max_per_payment_minor: 25_000,
          daily_limit_minor: 40_000,
          monthly_limit_minor: 0,
          approval_above_minor: 25_000,
          max_per_request_ulxc: 0,
          daily_limit_ulxc: 0,
          monthly_limit_ulxc: 0,
          approval_above_ulxc: 0,
          allowed_models: null,
          allowed_providers: null,
          active_from: '',
          active_until: '',
          timezone: 'UTC',
        })
      case 'GET /api/agents/ag_1/thread':
        return json({ agent_id: 'ag_1', items: [], read_at: null })
      case 'POST /api/agents/ag_1/read':
        return json({ agent_id: 'ag_1', read_at: new Date().toISOString() })
      case 'POST /api/agents/ag_1/pause':
        pausedAt = '2026-11-16T10:00:00Z'
        return json({ ...juno, paused_at: pausedAt })
      case 'GET /api/lxc/topup-options':
        return json({ usd_per_lxc: 0.1 })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
}

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
})

const open = async () => {
  await renderRouter('./src/app', { initialUrl: '/agent-card/ag_1' })
  await screen.findByTestId('acard-hero')
}

test('the agent’s name in its chat’s header opens its card', async () => {
  mockBff()
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  await fireEvent.press(await screen.findByRole('link', { name: 'Juno, AI agent, Your agent, open its card' }))
  expect(await screen.findByTestId('acard-hero')).toBeTruthy()
  expect(screen).toHavePathname('/agent-card/ag_1')
})

test('the card holds Lens’s facts only: the checked owner, its own account and card, its four limits and the three rules', async () => {
  mockBff()
  await open()
  const hero = within(screen.getByTestId('acard-hero'))
  expect(hero.getByText('Juno')).toBeTruthy()
  expect(hero.getByText('AI agent')).toBeTruthy()
  expect(hero.getByText('Your agent · Running')).toBeTruthy()

  const facts = within(screen.getByTestId('acard-facts'))
  expect(facts.getByLabelText('Owner: Maya Lind (you), identity checked')).toBeTruthy()
  expect(facts.getByTestId('acard-owner-checked')).toBeTruthy()
  expect(facts.getByLabelText('Its own account: €600.00 · pays in euros')).toBeTruthy()
  expect(facts.getByLabelText('Its own card: Virtual · active')).toBeTruthy()
  // What Lens doesn't hold is left out, never made up.
  expect(screen.queryByText('Built by')).toBeNull()
  expect(screen.queryByText('Runs on')).toBeNull()

  const limits = within(screen.getByTestId('acard-limits'))
  expect(limits.getByLabelText('Per payment: €250.00')).toBeTruthy()
  expect(limits.getByLabelText('Per day: €400.00')).toBeTruthy()
  expect(limits.getByLabelText('Per month: No limit')).toBeTruthy()
  expect(limits.getByLabelText('Asks its owner above: €250.00')).toBeTruthy()

  const rules = within(screen.getByTestId('acard-rules'))
  expect(rules.getByText('Takes money instructions only from its owner')).toBeTruthy()
  expect(rules.getByText('Sees only the chats it was added to')).toBeTruthy()
  expect(rules.getByText('Can’t remove its label')).toBeTruthy()
})

test('an owner no check confirmed has no identity mark, and a card Lens doesn’t hold is left out', async () => {
  mockBff({ card: 'none', verification: null })
  await open()
  const facts = within(screen.getByTestId('acard-facts'))
  expect(facts.getByLabelText('Owner: Lind household (you)')).toBeTruthy()
  expect(facts.queryByTestId('acard-owner-checked')).toBeNull()
  expect(facts.queryByText('Its own card')).toBeNull()
})

test('Change opens Cards, where its limits are changed today', async () => {
  mockBff()
  await open()
  await fireEvent.press(screen.getByRole('link', { name: 'Change Juno’s limits' }))
  expect(screen).toHavePathname('/cards')
})

test('Money, rules and payments opens its page', async () => {
  mockBff()
  await open()
  await fireEvent.press(screen.getByText('Money, rules and payments'))
  expect(screen).toHavePathname('/agents/ag_1')
})

test('Pause makes today’s pause call', async () => {
  mockBff()
  await open()
  await fireEvent.press(screen.getByText('Pause Juno'))
  await screen.findByText('Your agent · Paused')
  expect(screen.getByText('Resume Juno')).toBeTruthy()
  expect(calls.filter((c) => c === 'POST /api/agents/ag_1/pause')).toHaveLength(1)
})
