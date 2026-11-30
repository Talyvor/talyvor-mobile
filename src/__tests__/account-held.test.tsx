import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'

// B30.151 — the phone's half of suite B30.150. While Lens holds an account for review (B30.149) the phone says one calm
// line and greys out the money actions with that line as their reason; reading still works. An account that is not held
// is unchanged, and no screen names sanctions, a list or a match.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
jest.mock('../../modules/talyvor-keys', () => ({ isAvailable: () => true, sign: async () => '', deleteKey: async () => undefined }))

/** Lens's AccountReviewSentence, as the BFF passes it through (suite B30.150). */
const SENTENCE = 'We’re checking a few details on your account. We’ll be in touch.'

const agents = [{ id: 'ag_1', name: 'Research', balance_ulxc: 5_000_000, spent_ulxc: 0, created_at: '2026-10-01T00:00:00Z' }]

/** Lens behind the BFF, for a Business and Hybrid account that is held for review or not. */
function mockBff(held: boolean) {
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
    switch (`${init.method ?? 'GET'} ${path}`) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/workspace/name':
        return json({ id: 'ws_1', name: 'Northwind Studio' })
      case 'GET /api/workspace/account':
        return json({ workspace_id: 'ws_1', account_type: 'business', money_kind: 'hybrid', ...(held ? { under_review: true, notice: SENTENCE } : {}) })
      case 'GET /api/workspace/areas':
        return json({ areas: [] })
      case 'GET /api/agents':
        return json({ workspace_balance_ulxc: 5_000_000, allocated_ulxc: 5_000_000, unallocated_ulxc: 0, spent_ulxc: 0, agents })
      case 'GET /api/agents/approvals':
        return json({ approvals: [] })
      case 'GET /api/money/payment-requests':
        return json({ requests: [] })
      case 'GET /api/agents/ag_1/summary':
        return json({ as_of: '2026-10-17T10:00:00Z', agent: agents[0], month: { start: '2026-10-01T00:00:00Z', end: '2026-11-01T00:00:00Z', spent_ulxc: 0, forecast_ulxc: 0, monthly_limit_ulxc: 0 }, approvals: [], card: { status: 'none' }, currency_accounts: [] })
      case 'GET /api/agents/ag_1/rules':
        return json({ max_per_request_ulxc: 1_000_000, daily_limit_ulxc: 0, monthly_limit_ulxc: 0, approval_above_ulxc: 0, allowed_models: null, allowed_providers: null, active_from: '', active_until: '', timezone: 'UTC' })
      case 'GET /api/agents/statement':
        return json({ from: '2026-11-01', to: '2026-12-01', accounts: [], lines: [] })
      case 'GET /api/money/notices':
        return json({ settings: { timezone: 'Europe/London', quiet_from: '', quiet_until: '', off: [] }, notices: [] })
      case 'GET /api/money/payees':
        return json({ payees: [{ id: 'py_1', name: 'Acme Hosting', country: 'GB', needs_confirmation: false, created_at: '2026-10-01T00:00:00Z' }] })
      case 'GET /api/money/payments':
        return json({ payments: [] })
      case 'GET /api/money/accounts':
        return json({ accounts: [{ id: 'acc_gbp', currency: 'GBP', purpose: 'company', status: 'open', name: 'The company · GBP', balance_minor: 100_000, test_minor: 0, live_minor: 100_000 }] })
    }
    return new Response(JSON.stringify({ error: 'no' }), { status: 404 })
  }) as unknown as typeof fetch
}

/** The control a screen reader finds by this label, among those not inside the tab bar. */
const control = (label: string | RegExp) => {
  const all = screen.getAllByLabelText(label).filter((n) => n.props.accessibilityState !== undefined)
  expect(all.length).toBeGreaterThan(0)
  return all[0]
}
const isDisabled = (n: { props: { accessibilityState?: { disabled?: boolean } } }) => n.props.accessibilityState?.disabled === true

/** Every word the screen draws, and every accessibility label and hint. */
function drawn(): string {
  const out: string[] = []
  const walk = (n: unknown) => {
    if (typeof n === 'string') out.push(n)
    else if (Array.isArray(n)) n.forEach(walk)
    else if (n && typeof n === 'object') {
      const props = (n as { props?: { accessibilityLabel?: unknown; accessibilityHint?: unknown } }).props
      for (const p of [props?.accessibilityLabel, props?.accessibilityHint]) if (typeof p === 'string') out.push(p)
      walk((n as { children?: unknown }).children)
    }
  }
  walk(screen.toJSON())
  return out.join('\n')
}

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
})

test('a held account: Home says the line, and Pay is greyed out with it as the reason', async () => {
  mockBff(true)
  await renderRouter('./src/app', { initialUrl: '/money' })
  expect(await screen.findByText(SENTENCE)).toBeTruthy()
  await waitFor(() => expect(isDisabled(control('Pay'))).toBe(true))
  expect(control('Pay').props.accessibilityHint).toBe(SENTENCE)
  expect(drawn()).not.toMatch(/sanction|list|match/i)
})


test('an account that is not held is unchanged: no line on Home, and its Pay works', async () => {
  mockBff(false)
  await renderRouter('./src/app', { initialUrl: '/money' })
  expect(await screen.findByText('Your team’s agents')).toBeTruthy()
  expect(screen.queryByText(SENTENCE)).toBeNull()
  expect(screen.queryByTestId('account-held')).toBeNull()
  expect(isDisabled(control('Pay'))).toBe(false)

})

test('a held account: Wallets greys out Add money and each agent’s Add money and Take back', async () => {
  mockBff(true)
  await renderRouter('./src/app', { initialUrl: '/wallets' })
  expect(await screen.findByText(SENTENCE)).toBeTruthy()
  await waitFor(() => expect(isDisabled(control('Add money to Research'))).toBe(true))
  expect(isDisabled(control('Add money'))).toBe(true)
  expect(control('Take back from Research').props.accessibilityHint).toBe(SENTENCE)
  expect(drawn()).not.toMatch(/sanction/i)
})


test('a held account: an agent’s Add money and Take back are greyed out with the line', async () => {
  mockBff(true)
  await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })
  expect(await screen.findByText(SENTENCE, {}, { timeout: 10_000 })).toBeTruthy()
  await waitFor(() => expect(isDisabled(control('Add money to Research'))).toBe(true))
  expect(control('Take back from Research').props.accessibilityHint).toBe(SENTENCE)
  expect(drawn()).not.toMatch(/sanction/i)
})


test('an account that is not held: an agent’s Add money works', async () => {
  mockBff(false)
  await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })
  expect(await screen.findByText('Rules', {}, { timeout: 10_000 })).toBeTruthy()
  expect(isDisabled(control('Add money to Research'))).toBe(false)
  expect(screen.queryByText(SENTENCE)).toBeNull()
})

test('an account that is not held: a payee’s Pay asks only for an amount, as before', async () => {
  mockBff(false)
  await renderRouter('./src/app', { initialUrl: '/payees/py_1' })
  const pay = await screen.findByRole('button', { name: 'Pay' })
  expect(pay.props.accessibilityHint).toBe('Add an amount.')
  expect(screen.queryByText(SENTENCE)).toBeNull()
})

// Last: typing an amount on a payee leaves the router unable to draw another screen in this file.
test('a held account: Pay still lists the payees, and a payee’s Pay is greyed out with the line', async () => {
  mockBff(true)
  await renderRouter('./src/app', { initialUrl: '/pay' })
  expect(await screen.findByText(SENTENCE)).toBeTruthy()
  expect(await screen.findByText('Acme Hosting')).toBeTruthy()

  await renderRouter('./src/app', { initialUrl: '/payees/py_1' })
  expect(await screen.findByText(SENTENCE)).toBeTruthy()
  fireEvent.changeText(await screen.findByLabelText('Amount in GBP'), '12.50')
  const pay = await screen.findByRole('button', { name: 'Pay £12.50' })
  expect(isDisabled(pay)).toBe(true)
  expect(pay.props.accessibilityHint).toBe(SENTENCE)
  expect(drawn()).not.toMatch(/sanction/i)
})
