import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

// B68.17 — the request card in an agent's chat on the phone (CHAT-DESIGN.md section 3, "A request" and "A decision"): the
// tangerine band, what the agent wants to pay, the two facts, Decline and Approve. Both decide through today's approval
// sheet's own code: Approve signs this approval's challenge with this phone's key after Face ID and sends exactly the body
// the sheet sends, and Decline sends what the sheet's Decline sends. A double press sends once; an expired request has no
// buttons; decided, the card turns into the decision and the agent's answer and the receipt land in the thread.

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
const lisbon = { kind: 'merchant', id: 'm_3', name: 'Lisbon Stay' }
const request = (expires: string) => ({
  kind: 'request',
  at: at(0, 9, 17),
  request: { approval_id: 'apr_1', amount: { minor: 41_200, currency: 'EUR' }, payee: lisbon, rule: 'approval_above', asks_above: { minor: 25_000, currency: 'EUR' }, left_this_month_after: { minor: 20_160, currency: 'EUR' }, expires_at: expires },
})
const words = { kind: 'message', at: at(0, 9, 17), message: { id: '2', author: 'agent', author_id: 'ag_1', body: 'Lisbon Stay is €412.00. That is above my €250.00 limit, so it needs your yes.', created_at: at(0, 9, 17) } }
const approval = (expires: string, status = 'pending') => ({
  id: 'apr_1',
  agent_id: 'ag_1',
  amount_ulxc: 4_460_000_000,
  model: '',
  memo: 'A hotel, 3 nights',
  payee: lisbon,
  status,
  created_at: at(0, 9, 17),
  expires_at: expires,
  paid_from: { kind: 'account', account_id: 'acc_j_eur', name: 'Juno’s euro account', currency: 'EUR', amount_minor: 41_200, balance_minor: 60_000 },
  asks_above_ulxc: 2_700_000_000,
  budget_left_after_ulxc: 2_180_000_000,
})

let calls: { call: string; body: unknown }[] = []

/** The BFF: Juno's chat with Lisbon Stay's €412.00 waiting. Once decided, the thread holds the decision, Juno's answer and
 * the receipt; `slow` holds Lens's answer to a decision until it is let go. */
function mockBff({ expires = at(1, 9, 17), slow }: { expires?: string; slow?: Promise<void> } = {}) {
  calls = []
  let decided: 'approved' | 'denied' | null = null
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
        return json({ approvals: [approval(expires, decided ?? 'pending')] })
      case 'GET /api/agents/ag_1/summary':
        return json({
          as_of: '2026-11-16T10:00:00Z',
          agent: juno,
          month: { start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z', spent_ulxc: 0, forecast_ulxc: 0, monthly_limit_ulxc: 0 },
          approvals: [],
          card: { status: 'none' },
          currency_accounts: [{ id: 'acc_j_eur', agent_id: 'ag_1', currency: 'EUR', purpose: 'agent', status: 'open', name: 'Juno · EUR', balance_minor: decided === 'approved' ? 18_800 : 60_000, test_minor: 0, live_minor: decided === 'approved' ? 18_800 : 60_000 }],
        })
      case 'GET /api/agents/ag_1/rules':
        return json({ currency: 'EUR', approval_above_minor: 25_000, max_per_request_ulxc: 0, daily_limit_ulxc: 0, monthly_limit_ulxc: 0, approval_above_ulxc: 0, allowed_models: null, allowed_providers: null, active_from: '', active_until: '', timezone: 'UTC' })
      case 'GET /api/agents/ag_1/thread': {
        if (!decided) return json({ agent_id: 'ag_1', items: [words, request(expires)], read_at: null })
        const outcome = decided === 'approved' ? 'approved' : 'declined'
        const decision = { ...request(expires), kind: 'decision', request: { ...request(expires).request, outcome, decided_at: at(0, 9, 41), by: { kind: 'owner', user_id: 'usr_1' } } }
        const answer = { kind: 'message', at: at(0, 9, 41), message: { id: '3', author: 'agent', author_id: 'ag_1', body: decided === 'approved' ? 'Thank you. Lisbon Stay is paid, 3 nights from the 14th.' : 'Understood. Nothing was sent.', created_at: at(0, 9, 41) } }
        const receipt = { kind: 'receipt', at: at(0, 9, 41), receipt: { id: 'prf_2', amount: { minor: 41_200, currency: 'EUR' }, payee: lisbon, rail: 'account', approved: true, approval_id: 'apr_1', by: { kind: 'owner', user_id: 'usr_1' } } }
        return json({ agent_id: 'ag_1', items: decided === 'approved' ? [words, decision, answer, receipt] : [words, decision, answer], read_at: null })
      }
      case 'POST /api/agents/ag_1/read':
        return json({ agent_id: 'ag_1', read_at: new Date().toISOString() })
      case 'POST /api/agents/approvals/apr_1/challenge':
        return json({ challenge: 'ch_apr_1' })
      case 'POST /api/agents/approvals/apr_1/approve':
      case 'POST /api/agents/approvals/apr_1/deny': {
        await slow
        decided = call.endsWith('approve') ? 'approved' : 'denied'
        return json({ ...approval(expires, decided), decided_at: at(0, 9, 41) })
      }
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

/** What a decision sent to Lens: the challenge asked for and the decision, each with its body. */
const decisionCalls = () => calls.filter((c) => /^POST \/api\/agents\/approvals\/apr_1\//.test(c.call))

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockStore.set('talyvor.device-key', 'dk_1')
  mockStore.set('talyvor.device-workspace', 'ws_1')
  mockPhone.reasons = []
})

const card = async () => within(await screen.findByTestId('thread-request-card'))

/** Opens Juno's chat and waits for the request card's buttons. */
const openChat = async () => {
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  const c = await card()
  await c.findByRole('button', { name: 'Approve' })
  return c
}

/** Today's approval sheet for the same request, decided as the sheet decides: what it sent, and what Face ID showed. */
async function todaysSheet(decide: (sheet: ReturnType<typeof within>) => Promise<void>) {
  mockBff()
  mockPhone.reasons = []
  await renderRouter('./src/app', { initialUrl: '/approvals/apr_1' })
  const sheet = within(await screen.findByTestId('approval-sheet'))
  await decide(sheet)
  await screen.findByTestId('approval-result')
  return { sent: decisionCalls(), reasons: mockPhone.reasons }
}

test('the card: the band with its expiry, what Juno wants to pay, the two facts, Decline and Approve, and the small line', async () => {
  mockBff()
  const c = await openChat()
  expect(c.getByText('Needs your yes')).toBeTruthy()
  expect(c.getByText('Expires tomorrow at 09:17')).toBeTruthy()
  expect(c.getByText('Juno wants to pay')).toBeTruthy()
  expect(c.getByText('€412.00')).toBeTruthy()
  expect(c.getByLabelText('to Lisbon Stay · A hotel, 3 nights')).toBeTruthy()
  expect(c.getByLabelText('Why it’s asking: Above its €250.00 limit')).toBeTruthy()
  expect(c.getByLabelText('Left this month after: €201.60')).toBeTruthy()
  expect(c.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['Decline', 'Approve'])
  expect(c.getByText('Face ID confirms it. This approves this payment only.')).toBeTruthy()
  // Money is never a bubble: the request's amount is in its card only.
  expect(within(screen.getByTestId('thread-bubble-agent')).queryByText('€412.00')).toBeNull()
})

test('Approve sends exactly what today’s sheet sends: this approval’s challenge signed with this phone’s key after Face ID', async () => {
  const today = await todaysSheet((sheet) => fireEvent.press(sheet.getByRole('button', { name: 'Approve with Face ID' })))
  expect(today.sent.map((c) => c.call)).toEqual(['POST /api/agents/approvals/apr_1/challenge', 'POST /api/agents/approvals/apr_1/approve'])

  mockBff()
  mockPhone.reasons = []
  const c = await openChat()
  await fireEvent.press(c.getByRole('button', { name: 'Approve' }))
  await waitFor(() => expect(decisionCalls()).toHaveLength(2))
  expect(decisionCalls()).toEqual(today.sent)
  expect(decisionCalls()[1].body).toEqual({ assertion: { device_id: 'dk_1', challenge: 'ch_apr_1', signature: 'signed:talyvor-device-v1:ch_apr_1' } })
  expect(mockPhone.reasons).toEqual(today.reasons)

  // Decided: the card is the decision, and Juno's answer, the receipt and the balance after it arrive in the thread.
  const decision = within(await screen.findByTestId('thread-decision'))
  expect(decision.getByText('APPROVED BY YOU')).toBeTruthy()
  expect(decision.getByText('Approved')).toBeTruthy()
  expect(screen.queryByTestId('thread-request-card')).toBeNull()
  expect(await screen.findByText('Thank you. Lisbon Stay is paid, 3 nights from the 14th.', {}, { timeout: 5000 })).toBeTruthy()
  expect(within(await screen.findByTestId('thread-receipt')).getByText('Approved by you')).toBeTruthy()
  expect(await screen.findByLabelText('€188.00')).toBeTruthy()
})

test('Decline sends what today’s sheet’s Decline sends, with no reason asked, and the card turns into Declined by you', async () => {
  const today = await todaysSheet(async (sheet) => {
    await fireEvent.press(sheet.getByRole('button', { name: 'Decline' }))
    await fireEvent.press(within(screen.getByTestId('approval-sheet')).getByRole('button', { name: 'Decline' }))
  })

  mockBff()
  mockPhone.reasons = []
  const c = await openChat()
  await fireEvent.press(c.getByRole('button', { name: 'Decline' }))
  await waitFor(() => expect(decisionCalls().map((x) => x.call)).toContain('POST /api/agents/approvals/apr_1/deny'))
  expect(decisionCalls()).toEqual(today.sent)
  expect(mockPhone.reasons).toEqual(today.reasons)
  expect(calls.some((x) => x.call.endsWith('/approve'))).toBe(false)
  const decision = within(await screen.findByTestId('thread-decision'))
  expect(decision.getByText('DECLINED BY YOU')).toBeTruthy()
  expect(decision.getByText(/Nothing was sent$/)).toBeTruthy()
})

test('on a phone without the key, Decline goes unsigned, as today’s sheet sends it, and Approve signs nothing', async () => {
  mockStore.delete('talyvor.device-key')
  mockBff()
  const c = await openChat()
  await fireEvent.press(c.getByRole('button', { name: 'Approve' }))
  expect(await c.findByText('Nothing was approved. Turn on approving with Face ID on this phone first.')).toBeTruthy()
  expect(decisionCalls()).toEqual([])
  await fireEvent.press(c.getByRole('button', { name: 'Decline' }))
  await waitFor(() => expect(decisionCalls()).toEqual([{ call: 'POST /api/agents/approvals/apr_1/deny', body: undefined }]))
  expect(mockPhone.reasons).toEqual([])
})

test('a double press sends once', async () => {
  let go = () => undefined as void
  mockBff({ slow: new Promise<void>((r) => (go = r)) })
  const c = await openChat()
  const approve = c.getByRole('button', { name: 'Approve' })
  // Two presses in one moment, then a third while Lens has not answered yet.
  await act(async () => {
    fireEvent.press(approve)
    fireEvent.press(approve)
  })
  await waitFor(() => expect(decisionCalls().map((x) => x.call)).toContain('POST /api/agents/approvals/apr_1/approve'))
  await fireEvent.press(c.getByRole('button', { name: 'Approve' }))
  await act(async () => go())
  await screen.findByTestId('thread-decision')
  expect(decisionCalls().map((x) => x.call)).toEqual(['POST /api/agents/approvals/apr_1/challenge', 'POST /api/agents/approvals/apr_1/approve'])
  expect(mockPhone.reasons).toHaveLength(1)
})

test('an expired request has no buttons: it reads as Lens draws one nobody answered', async () => {
  mockBff({ expires: new Date(Date.now() - 60_000).toISOString() })
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  const decision = within(await screen.findByTestId('thread-decision'))
  expect(decision.getByText('NOBODY ANSWERED IN TIME')).toBeTruthy()
  expect(decision.getByText('Expired')).toBeTruthy()
  expect(decision.getByText('€412.00 to Lisbon Stay. Nothing was sent')).toBeTruthy()
  expect(screen.queryByTestId('thread-request-card')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull()
})

