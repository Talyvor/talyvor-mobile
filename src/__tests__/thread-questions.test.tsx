import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

// B69.46 — three questions in an agent's chat on the phone (CHAT-DESIGN.md section 9, screen 12; Lens B69.44), as the web's
// B69.45: unanswered, each answer is a pill to tap; answered, the block is a record (the chosen answer an ink pill with a
// tick, the others outlined, none a button); and a double tap sends one answer.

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

const juno = { id: 'ag_1', name: 'Juno', description: 'Books trips', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z', fiat_currency: 'EUR', wallet_kind: 'fiat' }
const today = (h: number, m: number) => {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}

let chosen: (number | null)[] = [null, null, null]
const asked = () => ({
  id: 'qs_1',
  agent_id: 'ag_1',
  created_at: today(9, 36),
  questions: [
    { id: 'q_dates', label: 'Dates', answers: ['11 to 13 Dec', '12 to 14 Dec'], chosen: chosen[0] },
    { id: 'q_who', label: 'Who', answers: ['Two of us', 'Just me'], chosen: chosen[1] },
    { id: 'q_budget', label: 'Budget', answers: ['Up to €1,200', 'Up to €800', 'No limit'], chosen: chosen[2] },
  ],
})
const thread = () => [
  { kind: 'message', at: today(9, 36), message: { id: 'm1', author: 'agent', author_id: 'ag_1', body: 'Three quick questions.', created_at: today(9, 36) } },
  { kind: 'questions', at: today(9, 36), questions: asked() },
]

let answers: { path: string; body: unknown }[] = []
let threadReads = 0

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  chosen = [null, null, null]
  answers = []
  threadReads = 0
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://bff.test', '').split('?')[0]
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    const answered = /^POST \/api\/agents\/ag_1\/questions\/(q_\w+)\/answer$/.exec(call)
    if (answered) {
      const n = (JSON.parse(String(init.body)) as { answer: number }).answer
      answers.push({ path, body: JSON.parse(String(init.body)) })
      await new Promise((r) => setTimeout(r, 20))
      const at = ['q_dates', 'q_who', 'q_budget'].indexOf(answered[1])
      if (chosen[at] !== null) return json({ error: 'answered already' }, 409)
      chosen[at] = n
      const q = asked().questions[at]
      return json({ questions: asked(), message: { id: `m_ans_${at}`, author: 'owner', author_id: 'usr_1', body: `${q.label}: ${q.answers[n]}`, created_at: today(9, 37) } })
    }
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
        threadReads++
        return json({ agent_id: 'ag_1', items: thread(), read_at: null })
      case 'POST /api/agents/ag_1/read':
        return json({ agent_id: 'ag_1', read_at: new Date().toISOString() })
      case 'GET /api/chats':
        return json({ chats: [] })
      case 'GET /api/money/payment-requests':
        return json({ requests: [] })
      case 'GET /api/money/accounts':
        return json({ accounts: [] })
      case 'GET /api/money/devices':
        return json({ devices: [] })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
})

const openChat = async () => {
  await renderRouter('./src/app', { initialUrl: '/chats/ag_1' })
  return within(await screen.findByTestId('thread-questions'))
}

test('unanswered, each question is its label and one pill per answer, each a tap', async () => {
  const block = await openChat()
  expect(block.getAllByTestId('thread-question')).toHaveLength(3)
  expect(block.getByText('Dates')).toBeTruthy()
  expect(block.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
    'Dates: 11 to 13 Dec',
    'Dates: 12 to 14 Dec',
    'Who: Two of us',
    'Who: Just me',
    'Budget: Up to €1,200',
    'Budget: Up to €800',
    'Budget: No limit',
  ])
  expect(block.queryByTestId('question-chosen')).toBeNull()
})

test('answered, it stays as a record: the chosen answer an ink pill with a tick, the others outlined, none a button', async () => {
  chosen = [1, 0, 2]
  const block = await openChat()
  expect(block.queryByTestId('thread-question')).toBeNull()
  expect(block.queryAllByRole('button')).toHaveLength(0)
  expect(block.getAllByTestId('question-chosen').map((p) => p.props.accessibilityLabel)).toEqual(['12 to 14 Dec, your answer', 'Two of us, your answer', 'No limit, your answer'])
  expect(block.getAllByTestId('question-not-chosen')).toHaveLength(4)
})

// B57.285 — the block in Pocket (CHAT-DESIGN.md section 9, screen 12; prototype src/chat3.css .qs, .qrow, .qans): the chosen
// answer wears the reference's ringed tick at 16, beside small text, and labels and pills are 650, Pocket's semibold.
test('in Pocket, the chosen answer wears the ringed tick and labels and pills are semibold', async () => {
  chosen = [1, null, null]
  const block = await openChat()
  const pick = block.getByTestId('question-chosen')
  const tick = within(pick).getByTestId('icon-approvals', { includeHiddenElements: true })
  expect([tick.props.width, tick.props.height]).toEqual([16, 16])
  expect(within(pick).queryByTestId('icon-check', { includeHiddenElements: true })).toBeNull()
  const semibold = (t: { props: Record<string, unknown> }) => ([t.props.style].flat(9) as { fontFamily?: string }[]).find((s) => s?.fontFamily)?.fontFamily
  expect(semibold(block.getByText('Dates'))).toBe('Figtree_600SemiBold')
  expect(semibold(block.getByText('Just me'))).toBe('Figtree_600SemiBold')
  expect(semibold(within(pick).getByText('12 to 14 Dec'))).toBe('Figtree_600SemiBold')
})

test('a double tap sends one answer through the app server; the question becomes its record and the answer shows as yours', async () => {
  const block = await openChat()
  const pill = block.getByLabelText('Dates: 12 to 14 Dec')
  fireEvent.press(pill)
  fireEvent.press(pill)
  await waitFor(() => expect(block.getByTestId('question-chosen').props.accessibilityLabel).toBe('12 to 14 Dec, your answer'))
  expect(answers).toEqual([{ path: '/api/agents/ag_1/questions/q_dates/answer', body: { answer: 1 } }])
  expect(block.getAllByTestId('thread-question')).toHaveLength(2)
  expect(within(screen.getByTestId('thread-bubble-owner')).getByText('Dates: 12 to 14 Dec')).toBeTruthy()
  // The thread is read again for the agent's reply, and Lens's record keeps the answer.
  const reads = threadReads
  await waitFor(() => expect(threadReads).toBeGreaterThan(reads + 1))
  expect(screen.getByTestId('question-chosen').props.accessibilityLabel).toBe('12 to 14 Dec, your answer')
  expect(answers).toHaveLength(1)
})
