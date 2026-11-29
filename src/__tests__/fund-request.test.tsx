import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

// B28.475 — the phone's twin of the web's B28.471: a fund request's approval link (Lens B28.73),
// /agents/<agent id>?fund_request=<id>, opens over the agent's screen the request as the BFF reads it, with the web's
// words. Approve asks Lens B50.67's challenge for exactly this request, signs it with this phone's key and sends only
// {"assertion"}; the mocked Lens then posts one fund entry whose ref is the request's key, as Lens's b2873 and b5067
// real-Postgres tests prove it does. Without this phone's key nothing is sent unsigned (B50.10). Decline sends no body
// and posts nothing. B57.245: drawn as the phone's approval sheet draws a request (p-approvals+sheet): Approve with Face ID,
// the approval sheet's no-key state, and a decided one's chip.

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

const research = { id: 'ag_1', name: 'Research', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z' }
const asked = {
  id: 'afr_1', agent_id: 'ag_1', amount_ulxc: 1_000_000_000, idempotency_key: 'fund-req-7', status: 'pending',
  requested_by: 'workspace_key:key:key_ci', created_at: '2026-11-29T09:17:00Z', approval_url: 'https://app.talyvor.com/agents/ag_1?fund_request=afr_1',
}

/** Every call the screen sent: its method, path and body. */
let calls: { call: string; body: unknown }[] = []
/** The mocked Lens's agent_postings: what approving the request posted. */
let postings: { agent_id: string; amount_ulxc: number; ref: string }[] = []

function mockBff({ challengeFor = asked }: { challengeFor?: typeof asked } = {}) {
  calls = []
  postings = []
  let request: Record<string, unknown> = { ...asked }
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ call, body })
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1', user: { sub: 'usr_me', email: 'me@example.com' } })
      case 'GET /api/workspace/name':
        return json({ id: 'ws_1', name: 'Northwind Studio' })
      case 'GET /api/workspace/account':
        return json({ account_type: 'business', money_kind: 'hybrid' })
      case 'GET /api/workspace/areas':
        return json({ areas: [] })
      case 'GET /api/lxc/topup-options':
        return json({ usd_per_lxc: 0.1 })
      case 'GET /api/keys':
        return json([{ id: 'key_ci', name: 'Deploy bot' }])
      case 'GET /api/agents':
        return json({ workspace_balance_ulxc: 5_000_000_000, allocated_ulxc: 0, unallocated_ulxc: 5_000_000_000, spent_ulxc: 0, agents: [research] })
      case 'GET /api/agents/approvals':
        return json({ approvals: [] })
      case 'GET /api/agents/ag_1/summary':
        return json({
          as_of: '2026-11-29T10:00:00Z',
          agent: research,
          month: { start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z', spent_ulxc: 0, forecast_ulxc: 0, monthly_limit_ulxc: 0 },
          approvals: [],
          card: { status: 'none' },
          currency_accounts: [],
        })
      case 'GET /api/agents/ag_1/rules':
        return json({ max_per_request_ulxc: 0, daily_limit_ulxc: 0, monthly_limit_ulxc: 0, approval_above_ulxc: 0, allowed_models: null, allowed_providers: null, active_from: '', active_until: '', timezone: 'UTC' })
      case 'GET /api/money/devices':
        return json({ devices: [] })
      case 'GET /api/fund-requests/afr_1':
        return json(request)
      case 'POST /api/fund-requests/afr_1/challenge':
        return json({ challenge: 'ch_fr', allow_credentials: [], fund_request: challengeFor })
      case 'POST /api/fund-requests/afr_1/approve': {
        // Lens B50.67: in a workspace holding a key, only with an assertion over this request's challenge.
        if (body?.assertion?.challenge !== 'ch_fr' || body.assertion.device_id !== 'dev_1') return json({ error: 'sign it' }, 403)
        if (request.status !== 'pending') return json({ error: 'already decided' }, 409)
        postings.push({ agent_id: 'ag_1', amount_ulxc: asked.amount_ulxc, ref: asked.idempotency_key })
        request = { ...request, status: 'approved', decided_by: 'jwt:user:usr_me', decided_at: '2026-11-29T09:20:00Z' }
        return json(request)
      }
      case 'POST /api/fund-requests/afr_1/decline':
        request = { ...request, status: 'declined', decided_by: 'jwt:user:usr_me', decided_at: '2026-11-29T09:20:00Z' }
        return json(request)
    }
    return json({ error: 'not found' }, 404)
  }) as unknown as typeof fetch
}

beforeEach(() => {
  mockSigned.length = 0
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockStore.set('talyvor.device-key', 'dev_1')
  mockStore.set('talyvor.device-workspace', 'ws_1')
})

const decisions = () => calls.filter((c) => c.call.startsWith('POST /api/fund-requests/')).map((c) => ({ call: c.call, body: c.body }))
const open = async () => {
  await renderRouter('./src/app', { initialUrl: '/agents/ag_1?fund_request=afr_1' })
  const sheet = within(await screen.findByTestId('fund-request', {}, { timeout: 10_000 }))
  await sheet.findByText('Add money to Research', {}, { timeout: 10_000 })
  return sheet
}

test('the link opens the request; Approve, pressed twice, signs its challenge once and funds the agent once', async () => {
  mockBff()
  const sheet = await open()
  expect(await sheet.findByText('From your company’s account. It holds $500.00.')).toBeTruthy()
  expect(sheet.getByLabelText('$100.00')).toBeTruthy()
  expect(sheet.getByLabelText('Asked by: Your key “Deploy bot”')).toBeTruthy()
  expect(sheet.getByLabelText(/^Asked: 29 Nov at \d\d:\d\d$/)).toBeTruthy()
  expect(sheet.getByText('This approves this amount only, once.')).toBeTruthy()

  const approve = sheet.getByRole('button', { name: 'Approve with Face ID' })
  await act(async () => {
    void fireEvent.press(approve)
    void fireEvent.press(approve)
  })
  expect(await sheet.findByText(/^Approved by you on 29 Nov at \d\d:\d\d\. It was added to Research\.$/)).toBeTruthy()
  expect(mockSigned).toEqual([{ message: 'talyvor-device-v1:ch_fr', reason: 'Approve $100.00 for Research' }])
  expect(decisions()).toEqual([
    { call: 'POST /api/fund-requests/afr_1/challenge', body: undefined },
    { call: 'POST /api/fund-requests/afr_1/approve', body: { assertion: { device_id: 'dev_1', challenge: 'ch_fr', signature: 'sig' } } },
  ])
  // One fund posting, its ref the request's key.
  expect(postings).toEqual([{ agent_id: 'ag_1', amount_ulxc: 1_000_000_000, ref: 'fund-req-7' }])
})

test('Decline sends no body and posts nothing', async () => {
  mockBff()
  const sheet = await open()
  await fireEvent.press(sheet.getByRole('button', { name: 'Decline' }))
  expect(await sheet.findByText(/^Declined by you on 29 Nov at \d\d:\d\d\. Nothing moved\.$/)).toBeTruthy()
  // B57.245: a decided one carries how it ended as the approval landing's chip.
  expect(sheet.getByText('Declined')).toBeTruthy()
  expect(decisions()).toEqual([{ call: 'POST /api/fund-requests/afr_1/decline', body: undefined }])
  expect(mockSigned).toEqual([])
  expect(postings).toEqual([])
})

test('without this phone’s key, the sheet offers no Approve and says how to turn it on, as the approval sheet does', async () => {
  mockBff()
  mockStore.delete('talyvor.device-key')
  const sheet = await open()
  expect(await sheet.findByText('Turn on Approve with Face ID on this phone first.')).toBeTruthy()
  expect(sheet.getByRole('button', { name: 'Approvals on this phone' })).toBeTruthy()
  expect(sheet.queryByRole('button', { name: /^Approve/ })).toBeNull()
  expect(decisions()).toEqual([])
  expect(postings).toEqual([])
})

test('a challenge for another amount is never signed', async () => {
  mockBff({ challengeFor: { ...asked, amount_ulxc: 9_000_000_000 } })
  const sheet = await open()
  await fireEvent.press(sheet.getByRole('button', { name: 'Approve with Face ID' }))
  expect(await sheet.findByText('What you were asked to sign is not what was shown, so nothing was signed. Nothing moved.')).toBeTruthy()
  await waitFor(() => expect(decisions()).toEqual([{ call: 'POST /api/fund-requests/afr_1/challenge', body: undefined }]))
  expect(mockSigned).toEqual([])
  expect(postings).toEqual([])
})
