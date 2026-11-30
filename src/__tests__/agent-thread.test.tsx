import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

// B68.16 — a chat with an agent on the phone (CHAT-DESIGN.md section 3): the first line first, then Lens's timeline in its
// order with a pill for each day; what the owner and the agent write are bubbles, and a receipt and a decision are solid
// cards, never bubbles; opening it marks it read; a request waiting is one row that opens today's approval sheet; a
// message goes to Lens and the agent's answer shows when it lands; the money button's sheet opens today's sheets.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
jest.mock('../components/agent-thread', () => ({ ...jest.requireActual('../components/agent-thread'), REPLY_POLL_MS: 50 }))

const juno = { id: 'ag_1', name: 'Juno', description: 'Books and pays for trips', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z', fiat_currency: 'EUR', wallet_kind: 'fiat' }
const accounts = [
  { id: 'acc_eur', currency: 'EUR', purpose: 'company', status: 'open', name: 'The company · EUR', balance_minor: 900_000, test_minor: 0, live_minor: 900_000 },
  { id: 'acc_j_eur', agent_id: 'ag_1', currency: 'EUR', purpose: 'agent', status: 'open', name: 'Juno · EUR', balance_minor: 60_000, test_minor: 0, live_minor: 60_000 },
]
const today = (h: number, m: number) => {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}
const msg = (id: string, author: 'owner' | 'agent', body: string, at: string) => ({ kind: 'message', at, message: { id, author, author_id: author === 'owner' ? 'usr_1' : 'ag_1', body, created_at: at } })
const payee = { kind: 'merchant', id: 'm_1', name: 'Skyline Air' }
const THREAD = [
  msg('1', 'owner', 'Book me a flight to Lisbon', '2026-11-12T13:58:00Z'),
  { kind: 'receipt', at: '2026-11-12T14:05:00Z', receipt: { id: 'prf_1', amount: { minor: 18_640, currency: 'EUR' }, payee, rail: 'card', approved: false } },
  { kind: 'decision', at: '2026-11-12T15:00:00Z', request: { approval_id: 'apr_0', amount: { minor: 9_000, currency: 'EUR' }, payee: { kind: 'merchant', id: 'm_2', name: 'Taxi Lisboa' }, rule: 'approval_above', asks_above: null, left_this_month_after: null, expires_at: null, outcome: 'declined', decided_at: '2026-11-12T15:10:00Z', by: { kind: 'owner', user_id: 'usr_1' } } },
  msg('2', 'agent', 'Lisbon Stay is €412.00. That is above my €250.00 limit, so it needs your yes.', today(9, 17)),
  { kind: 'request', at: today(9, 17), request: { approval_id: 'apr_1', amount: { minor: 41_200, currency: 'EUR' }, payee: { kind: 'merchant', id: 'm_3', name: 'Lisbon Stay' }, rule: 'approval_above', asks_above: { minor: 25_000, currency: 'EUR' }, left_this_month_after: { minor: 20_160, currency: 'EUR' }, expires_at: '2099-01-01T09:17:00Z' } },
]

let calls: { call: string; body: unknown }[] = []

/** `threads` answers each read of the thread in turn, the last one again after that. */
function mockBff(threads: unknown[][] = [THREAD]) {
  calls = []
  const reads = [...threads]
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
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
        return json({
          as_of: '2026-11-16T10:00:00Z',
          agent: juno,
          month: { start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z', spent_ulxc: 0, forecast_ulxc: 0, monthly_limit_ulxc: 0 },
          approvals: [],
          card: { status: 'none' },
          currency_accounts: [accounts[1]],
        })
      case 'GET /api/agents/ag_1/rules':
        return json({ currency: 'EUR', approval_above_minor: 25_000, max_per_request_ulxc: 0, daily_limit_ulxc: 0, monthly_limit_ulxc: 0, approval_above_ulxc: 0, allowed_models: null, allowed_providers: null, active_from: '', active_until: '', timezone: 'UTC' })
      case 'GET /api/agents/ag_1/thread':
        return json({ agent_id: 'ag_1', items: reads.length > 1 ? reads.shift() : reads[0], read_at: null })
      case 'POST /api/agents/ag_1/read':
        return json({ agent_id: 'ag_1', read_at: new Date().toISOString() })
      case 'POST /api/agents/ag_1/messages': {
        const body = JSON.parse(String(init.body)) as { body: string }
        return json({ id: '9', author: 'owner', author_id: 'usr_1', body: body.body, created_at: today(9, 30) }, 201)
      }
      case 'POST /api/agents/ag_1/pause':
        return json({ ...juno, paused_at: '2026-11-16T10:00:00Z' })
      case 'GET /api/money/accounts':
        return json({ accounts })
      case 'GET /api/lxc/topup-options':
        return json({ usd_per_lxc: 0.1 })
      case 'GET /api/money/devices':
        return json({ devices: [] })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
}

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
})

const open = async () => {
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  await screen.findByTestId('thread-first-line')
}

test('the first line is first, then Lens’s items in order with a pill for each day; money is a card, never a bubble; opening marks it read', async () => {
  mockBff()
  await open()
  expect(screen.getByText('Juno is an AI agent. Talyvor\'s agent service and the company that runs its AI read what you write here.')).toBeTruthy()
  // The order on screen: the first line, the owner's message, the receipt, the decision, the agent's words, the request.
  const ids = ['thread-first-line', 'thread-bubble-owner', 'thread-receipt', 'thread-decision', 'thread-bubble-agent', 'thread-request']
  const order: string[] = []
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walk)
    const node = n as { props?: { testID?: string }; children?: unknown[] }
    if (node.props?.testID && ids.includes(node.props.testID)) order.push(node.props.testID)
    node.children?.forEach(walk)
  }
  walk(screen.toJSON())
  expect(order).toEqual(ids)
  const pills = screen.getAllByText(/^(Today|12 Nov)$/).map((t) => t.props.children)
  expect(pills).toEqual(['12 Nov', 'Today'])

  // Money is never a bubble: the receipt's amount and the decision are in their cards, and no bubble holds an amount of Lens's.
  const receipt = within(screen.getByTestId('thread-receipt'))
  expect(receipt.getByText('RECEIPT')).toBeTruthy()
  expect(receipt.getByText('Paid')).toBeTruthy()
  expect(receipt.getByText('€186.40')).toBeTruthy()
  expect(receipt.getByText('Inside Juno’s rules')).toBeTruthy()
  expect(within(screen.getByTestId('thread-decision')).getByText('DECLINED BY YOU')).toBeTruthy()
  expect(within(screen.getByTestId('thread-decision')).getByText('€90.00 to Taxi Lisboa · 12 Nov. Nothing was sent')).toBeTruthy()
  for (const b of [...screen.getAllByTestId('thread-bubble-owner'), ...screen.getAllByTestId('thread-bubble-agent')]) expect(within(b).queryByText('€186.40')).toBeNull()

  // The header: the face, the name, AI agent, and its balance.
  expect(screen.getByTestId('thread-ai-label')).toBeTruthy()
  expect(screen.getByLabelText('€600.00')).toBeTruthy()
  await waitFor(() => expect(calls.filter((c) => c.call === 'POST /api/agents/ag_1/read')).toHaveLength(1))
})

test('a request waiting is one row that opens today’s approval sheet', async () => {
  mockBff()
  await open()
  await fireEvent.press(screen.getByRole('link', { name: 'Needs your yes, €412.00 to Lisbon Stay, review' }))
  await waitFor(() => expect(screen).toHavePathname('/approvals/apr_1'))
})

test('a message goes to Lens as its words alone, and the agent’s answer shows when it lands', async () => {
  const answer = msg('10', 'agent', 'Booked nothing yet. Shall I hold the room?', today(9, 31))
  const mine = msg('9', 'owner', 'Is breakfast in it?', today(9, 30))
  mockBff([THREAD, THREAD, [...THREAD, mine, answer]])
  await open()
  expect(screen.getByRole('button', { name: 'Send' }).props.accessibilityState.disabled).toBe(true)
  await fireEvent.changeText(screen.getByLabelText('Message Juno'), '  Is breakfast in it?  ')
  await fireEvent.press(screen.getByRole('button', { name: 'Send' }))
  expect(calls.filter((c) => c.call === 'POST /api/agents/ag_1/messages').map((c) => c.body)).toEqual([{ body: 'Is breakfast in it?' }])
  expect(await screen.findByText('Is breakfast in it?')).toBeTruthy()
  expect(await screen.findByText('Booked nothing yet. Shall I hold the room?', {}, { timeout: 5000 })).toBeTruthy()
  // Sent once: what Lens kept is drawn once, not beside the copy drawn while it was sent.
  expect(screen.getAllByText('Is breakfast in it?')).toHaveLength(1)
})

test('the money button opens Juno’s money: Add money and Take back open today’s sheets, Change a limit opens Cards, and Pause pauses', async () => {
  mockBff()
  await open()
  const money = async () => {
    await fireEvent.press(screen.getByRole('button', { name: 'Juno’s money' }))
    return within(await screen.findByTestId('thread-money'))
  }
  expect(screen.getByText('€')).toBeTruthy()
  let sheet = await money()
  expect(sheet.getByText('Juno’s money')).toBeTruthy()
  expect(sheet.getByText('Juno holds €600.00 and pays up to €250.00 on its own.')).toBeTruthy()
  expect(sheet.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['Close', 'Add money', 'Take back', 'Change a limit', 'Pause Juno'])
  await fireEvent.press(sheet.getByRole('button', { name: 'Pause Juno' }))
  await waitFor(() => expect(calls.some((c) => c.call === 'POST /api/agents/ag_1/pause')).toBe(true))

  sheet = await money()
  await fireEvent.press(sheet.getByRole('button', { name: 'Take back' }))
  expect(await screen.findByText(/Juno holds €600\.00\.$/)).toBeTruthy()

  await open()
  sheet = await money()
  await fireEvent.press(sheet.getByRole('button', { name: 'Add money' }))
  await waitFor(() => expect(screen).toHavePathname('/agents/ag_1'))
  expect(await screen.findByTestId('agent-funding')).toBeTruthy()

  await open()
  sheet = await money()
  await fireEvent.press(sheet.getByRole('button', { name: 'Change a limit' }))
  await waitFor(() => expect(screen).toHavePathname('/cards'))
})

test('the header opens the agent’s page', async () => {
  mockBff()
  await open()
  await fireEvent.press(screen.getByRole('link', { name: 'Juno, AI agent, Your agent, open its page' }))
  expect(await screen.findByTestId('agent-head')).toBeTruthy()
})
