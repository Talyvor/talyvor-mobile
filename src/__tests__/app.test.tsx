import { labelOf } from '@talyvor/bff-client'
import { render } from '@testing-library/react-native'
import { router } from 'expo-router'
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'
import * as compose from '@expo/ui/jetpack-compose'
import * as Notifications from 'expo-notifications'
import * as modifiers from '@expo/ui/jetpack-compose/modifiers'
import * as swiftUI from '@expo/ui/swift-ui'
import * as swiftModifiers from '@expo/ui/swift-ui/modifiers'
import { isValidElement, type ReactNode } from 'react'
import { AccessibilityInfo, ScrollView, StyleSheet } from 'react-native'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'

import { MoneyLabel } from '../components/money-label'
import { forgetReduceMotion } from '../motion'
import { SessionProvider } from '../session'
import { AgentsWidgetAndroid } from '../widgets/agents-widget-android'

// B40.11 DONE: signs in against a mocked BFF, shows Home with the pending approval first, and pauses an agent.

// The first render loads the whole router and the widget modules, which takes CI's runner past jest's default 5 s.
jest.setTimeout(30_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
let mockUuid = 0
jest.mock('expo-crypto', () => ({ randomUUID: () => `uuid-${++mockUuid}` }))
const mockSnapshots: { signedIn: boolean; total: string; agents: { id: string; paused: boolean; pauseUrl: string }[]; payees: { id: string; name: string; last: string; openUrl: string }[] }[] = []
// Each widget layout, as the 'widget' directive hands it to createWidget: the iPhone's and Android's.
jest.mock('expo-widgets', () => {
  const layouts: unknown[] = []
  return {
    ...jest.requireActual('../../__mocks__/expo-widgets'),
    layouts,
    createWidget: (_name: string, layout: unknown) => (layouts.push(layout), { updateSnapshot: (p: never) => mockSnapshots.push(p) }),
  }
})
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))

/** Face ID: `face` false is the person cancelling the check, so the key signs nothing. */
const mockPhone = { face: true, reasons: [] as string[], gone: false }
jest.mock('../../modules/talyvor-keys', () => ({
  isAvailable: () => true,
  sign: async (_: string, message: string, reason: string) => {
    mockPhone.reasons.push(reason)
    if (mockPhone.gone) throw Object.assign(new Error('this phone has no approval key'), { code: 'ERR_TALYVOR_KEY' })
    if (!mockPhone.face) throw Object.assign(new Error('Face ID did not confirm, so nothing was signed'), { code: 'ERR_BIOMETRIC' })
    return `signed:${message}`
  },
  deleteKey: async () => undefined,
}))

/** The BFF as the app sees it: one workspace, two agents, one approval waiting. The workspace has a key, so Lens refuses
 * an unsigned resume. */
function mockBff(
  start: {
    paused?: boolean
    allPaused?: boolean
    approvals?: unknown[]
    requests?: { id: string }[]
    /** B57.150: the prepared payments already decided (Lens B57.148) */
    decided?: { id: string }[]
    refuseSigned?: boolean
    sessionEnded?: boolean
    enrolments?: { id: string }[]
    labels?: 'live' | 'sandbox' | 'unread' | 'fail'
    usdPerLXC?: number
    areas?: string[]
    /** B57.66: the workspace's type and kind, its name, and its accounts in each currency */
    account?: { account_type: 'business' | 'personal'; money_kind: 'fiat' | 'stablecoin' | 'hybrid' }
    name?: string
    accounts?: unknown[] | 'fail'
    /** B57.70: what the agent's one read (summary) answers besides the agent: its requests waiting, its card frozen */
    agentApprovals?: unknown[]
    cardFrozen?: boolean
    /** B61.15: the statement's movements */
    lines?: unknown[]
  } = {},
) {
  const calls: { method: string; path: string; auth: string | undefined; body?: string; key?: string }[] = []
  let pausedAt = start.paused ? '2026-10-17T09:00:00Z' : undefined
  let allPausedAt = start.allPaused ? '2026-10-17T08:30:00Z' : undefined
  const agents = () => [
    { id: 'ag_1', name: 'Researcher', balance_ulxc: 12_500_000, spent_ulxc: 0, created_at: '2026-10-01T00:00:00Z', paused_at: pausedAt },
    { id: 'ag_2', name: 'Buyer', balance_ulxc: 3_000_000, spent_ulxc: 0, created_at: '2026-10-01T00:00:00Z' },
  ]
  let enrolments = start.enrolments ?? []
  let approvalStatus = 'pending'
  const routes: Partial<Record<string, (body?: string) => unknown>> = {
    // B55.4 — keys waiting to join (Lens B55.1): letting one in takes a phone key's signature over its own challenge.
    'GET /api/agents/keys/enrolments': () => ({ enrolments }),
    ...Object.fromEntries(enrolments.map((en) => [`POST /api/agents/keys/enrolments/${en.id}/challenge`, () => ({ challenge: `ch_${en.id}`, allow_credentials: [] })])),
    ...Object.fromEntries(enrolments.map((en) => [`POST /api/agents/keys/enrolments/${en.id}/approve`, (body?: string) => {
      if (JSON.parse(body ?? '{}').assertion?.challenge !== `ch_${en.id}`) return new Response(JSON.stringify({ error: 'economy: a passkey assertion is required' }), { status: 403 })
      enrolments = enrolments.filter((x) => x.id !== en.id)
      return { ...en, status: 'approved' }
    }])),
    ...Object.fromEntries(enrolments.map((en) => [`POST /api/agents/keys/enrolments/${en.id}/decline`, () => {
      enrolments = enrolments.filter((x) => x.id !== en.id)
      return { ...en, status: 'declined' }
    }])),
    'POST /auth/phone/start': () => ({ expires_at: '2099-01-01T00:00:00Z', sandbox: true, sandbox_code: '482913' }),
    'POST /auth/phone/finish': () => ({ check: 'chk_1', has_person: true, expires_at: '2099-01-01T00:00:00Z' }),
    'POST /auth/phone/signin': () => ({ signed_in: true, signup_unfinished: false, account_id: 'ws_1', token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }),
    'GET /auth/me': () => ({ workspace_id: 'ws_1' }),
    'GET /api/agents': () => ({
      workspace_balance_ulxc: 20_000_000,
      allocated_ulxc: 15_500_000,
      unallocated_ulxc: 4_500_000,
      spent_ulxc: 0,
      agents: agents(),
      all_paused_at: allPausedAt,
    }),
    'GET /api/agents/approvals': () => ({
      approvals: start.approvals ?? [{ id: 'apr_1', agent_id: 'ag_2', amount_ulxc: 2_000_000, model: '', payee: { kind: 'listing', id: 'l_1', name: 'GPU hour' }, status: approvalStatus, created_at: '2026-10-17T08:00:00Z' }],
    }),
    // B55.18: a decline may carry a reason the agent sees; Lens keeps it as deny_reason.
    'POST /api/agents/approvals/apr_1/challenge': () => ({ challenge: 'ch_apr_1' }),
    'POST /api/agents/approvals/apr_1/deny': (body) => {
      approvalStatus = 'denied'
      return { id: 'apr_1', agent_id: 'ag_2', amount_ulxc: 2_000_000, model: '', status: 'denied', deny_reason: JSON.parse(body ?? '{}').reason, created_at: '2026-10-17T08:00:00Z' }
    },
    // B57.70: the agent's page in one read (Lens B57.12, BFF B57.20): this month's spend, what waits for it, its card.
    'GET /api/agents/ag_1/summary': () => ({
      as_of: '2026-10-17T10:00:00Z',
      agent: agents()[0],
      all_paused_at: allPausedAt,
      month: { start: '2026-10-01T00:00:00Z', end: '2026-11-01T00:00:00Z', spent_ulxc: 4_000_000, forecast_ulxc: 6_000_000, monthly_limit_ulxc: 0 },
      approvals: start.agentApprovals ?? [],
      card: start.cardFrozen ? { status: 'frozen', currency: 'gbp', last4: '0005' } : { status: 'none' },
      currency_accounts: [],
    }),
    'GET /api/agents/ag_1/rules': () => ({ max_per_request_ulxc: 1_000_000, daily_limit_ulxc: 0, monthly_limit_ulxc: 0, approval_above_ulxc: 500_000, allowed_models: null, allowed_providers: null, active_from: '', active_until: '', timezone: 'UTC' }),
    'POST /api/agents/ag_1/fund': () => ({ balance_ulxc: 15_000_000 }),
    // B68.15: the chat list as Lens words it (B68.5): an agent with a request waiting first, then the rest, Help last.
    'GET /api/chats': () => {
      const pending = (start.approvals ?? [{ agent_id: 'ag_2', status: approvalStatus }]) as { agent_id: string; status: string }[]
      const waiting = (id: string) => pending.filter((a) => a.agent_id === id && a.status === 'pending').length
      const rows = agents().map((a) => ({
        kind: 'agent',
        id: a.id,
        name: a.name,
        state: a.paused_at || allPausedAt ? 'paused' : 'active',
        line: waiting(a.id) ? 'request' : a.paused_at || allPausedAt ? 'paused' : 'new',
        preview: waiting(a.id) ? 'Needs your yes · $0.20' : a.paused_at || allPausedAt ? 'Paused. It pays nothing' : 'Ready. Add money to start',
        at: '2026-10-17T08:00:00Z',
        waiting: waiting(a.id),
        unread: 0,
      }))
      rows.sort((x, y) => y.waiting - x.waiting)
      return { chats: [...rows, { kind: 'help', id: 'help', name: 'Talyvor Help', line: 'help', preview: 'Ask how anything in Talyvor works', at: null, waiting: 0, unread: 0 }] }
    },
    'GET /api/money/payees': () => ({
      payees: [
        { id: 'py_1', name: 'Acme Hosting', country: 'GB', needs_confirmation: false, created_at: '2026-10-01T00:00:00Z' },
        { id: 'py_2', name: 'Kite Accounting', country: 'GB', needs_confirmation: false, created_at: '2026-10-02T00:00:00Z' },
      ],
    }),
    'GET /api/money/payments': () => ({
      payments: [{ id: 'pm_1', payee_id: 'py_1', payee_name: 'Acme Hosting', amount_minor: 2500, currency: 'GBP', reference: 'Sept', status: 'completed', created_at: '2026-10-03T10:00:00Z' }],
    }),
    'GET /api/money/accounts': () =>
      start.accounts === 'fail' ? new Response(JSON.stringify({ error: 'down' }), { status: 502 }) : { accounts: start.accounts ?? [{ id: 'acc_gbp', currency: 'GBP', purpose: 'company', status: 'open', name: 'The company · GBP', balance_minor: 100_000, test_minor: 0, live_minor: 100_000 }] },
    ...(start.account ? { 'GET /api/workspace/account': () => ({ workspace_id: 'ws_1', ...start.account }) } : {}),
    ...(start.name ? { 'GET /api/workspace/name': () => ({ id: 'ws_1', name: start.name }) } : {}),
    'POST /api/money/payments/challenge': () => ({ challenge: 'ch_pay_1', allow_credentials: [] }),
    // B56.12: every money capability labelled as Lens answers it for this workspace; "unread" never answers.
    'GET /api/wallets/capabilities': () =>
      start.labels === 'unread'
        ? new Promise<never>(() => undefined)
        : start.labels === 'fail'
          ? new Response(JSON.stringify({ error: 'down' }), { status: 502 })
          : {
            capabilities: ['spend_on_talyvor', 'move_between_own_agents', 'buy_marketplace_listings', 'payments_out', 'pay_another_owner'].map((capability) => ({
              capability,
              name: capability,
              class: 'GREEN',
              real_money: start.labels === 'live',
              label: start.labels,
            })),
          },
    'GET /api/agents/statement': () => ({
      from: '2026-11-01',
      to: '2026-12-01',
      accounts: [{ account: 'agent:ag_1', opening_ulxc: 0, in_ulxc: 12_500_000, out_ulxc: 0, closing_ulxc: 12_500_000 }],
      lines: start.lines ?? [],
    }),
    // The workspace has a key, so Lens pays a person's payment only with a signature over its own challenge (B54.33).
    'POST /api/money/payments': (body) =>
      JSON.parse(body!).assertion
        ? { id: 'pm_2', payee_id: 'py_1', payee_name: 'Acme Hosting', amount_minor: 1250, currency: 'GBP', reference: 'October', status: 'pending', created_at: '2026-10-17T10:00:00Z' }
        : new Response(JSON.stringify({ error: 'economy: this workspace signs its payments with a passkey or the phone app' }), { status: 403 }),
    'GET /api/money/payment-requests?status=pending_approval': () => ({ requests: start.requests ?? [] }),
    'GET /api/money/payment-requests?status=decided': () => ({ requests: start.decided ?? [] }),
    ...Object.fromEntries([...(start.requests ?? []), ...(start.decided ?? [])].map((r) => [`GET /api/money/payment-requests/${r.id}`, () => r])),
    ...Object.fromEntries((start.requests ?? []).map((r) => [`POST /api/money/payment-requests/${r.id}/cancel`, () => ({ ...r, status: 'cancelled' })])),
    // B59.3: the areas the operator switched on for this workspace (Lens B59.1); a default workspace has none.
    ...(start.areas ? { 'GET /api/workspace/areas': () => ({ areas: start.areas }) } : {}),
    // Lens's peg, $0.10 an LXC, unless a test says it cannot be read (0).
    ...(start.usdPerLXC !== 0 ? { 'GET /api/lxc/topup-options': () => ({ usd_per_lxc: start.usdPerLXC ?? 0.1, min_usd_cents: 1000 }) } : {}),
    'POST /api/agents/ag_1/pause': () => {
      pausedAt = '2026-10-17T09:00:00Z'
      return agents()[0]
    },
    'POST /api/agents/ag_1/resume-challenge': () => ({ challenge: 'ch_resume_1' }),
    // B57.71: pausing every agent is instant; starting them again takes a signature over Lens's resume-all challenge.
    'POST /api/agents/pause-all': () => {
      allPausedAt = '2026-10-17T09:30:00Z'
      return { all_paused: true }
    },
    'POST /api/agents/resume-all/challenge': () => ({ challenge: 'ch_resume_all' }),
    'POST /api/agents/resume-all': (body) => {
      if (!body) return new Response(JSON.stringify({ error: "economy: this workspace approves with a passkey — sign this approval's challenge" }), { status: 403 })
      allPausedAt = undefined
      return { all_paused: false }
    },
    'POST /api/agents/ag_1/resume': (body) => {
      if (!body) return new Response(JSON.stringify({ error: "economy: this workspace approves with a passkey — sign this approval's challenge" }), { status: 403 })
      if (start.refuseSigned) return new Response(JSON.stringify({ error: 'economy: device key revoked' }), { status: 403 })
      if (start.sessionEnded) return new Response(JSON.stringify({ error: 'unauthorised' }), { status: 401 })
      pausedAt = undefined
      return agents()[0]
    },
  }
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://bff.test', '')
    const method = init.method ?? 'GET'
    const headers = init.headers as Record<string, string>
    const auth = headers.Authorization
    calls.push({ method, path, auth, body: init.body as string | undefined, key: headers['Idempotency-Key'] })
    const route = routes[`${method} ${path}`] ?? routes[`${method} ${path.split('?')[0]}`]
    const signedIn = path.startsWith('/auth/') || auth === 'Bearer session-1'
    const answer = route && signedIn ? route(init.body as string | undefined) : { error: 'no' }
    if (answer instanceof Response || answer instanceof Promise) return answer
    return new Response(JSON.stringify(answer), { status: route ? (signedIn ? 200 : 401) : 404 })
  }) as unknown as typeof fetch
  return calls
}

test('signs in, lands on Chats (B68.14), shows the pending approval first on Money, and pauses an agent', async () => {
  const calls = mockBff()
  await renderRouter('./src/app', { initialUrl: '/' })

  await fireEvent.press(await screen.findByRole('button', { name: 'Log in' }))
  await fireEvent.changeText(await screen.findByLabelText('Phone number'), '7700 900456')
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }))
  await fireEvent.changeText(await screen.findByLabelText('Code'), '482913')
  expect(await screen.findByText('Enter your passcode')).toBeTruthy()
  for (const d of '418263') await fireEvent.press(screen.getByRole('button', { name: d }))
  // B68.14 — Chats is the first screen after the passcode, its count the request waiting.
  expect(await screen.findByRole('button', { name: 'Chats, 1 waiting', selected: true })).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Money' }))
  expect(await screen.findByText('1 payment waits for your yes')).toBeTruthy()
  expect(calls.find((c) => c.path === '/auth/phone/signin')?.body).toBe(JSON.stringify({ check: 'chk_1', passcode: '418263' }))
  // B61.27 — the door reads Lens's public Sandbox labels before anyone signs in; everything else carries the session.
  expect(calls.filter((c) => c.path.startsWith('/api/') && c.path !== '/api/pricing').every((c) => c.auth === 'Bearer session-1')).toBe(true)

  // What waits first: the row that counts it, then the request, then the agents.
  const order = ['1 payment waits for your yes', 'Buyer wants to use GPU hour', 'Researcher']
  const texts = screen.getAllByText(/./).map((t) => [t.props.children].flat().join(''))
  const at = order.map((o) => texts.findIndex((t) => t.startsWith(o)))
  expect(at.every((i) => i >= 0)).toBe(true)
  expect([...at].sort((a, b) => a - b)).toEqual(at)

  await fireEvent.press(screen.getByLabelText('Researcher, running'))
  await fireEvent.press(await screen.findByRole('button', { name: 'Researcher’s rules' }))
  expect(await screen.findByText('Spends at most $0.10 on one request.')).toBeTruthy()
  expect(screen.getByText('Asks you first above $0.05.')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }))
  await fireEvent.press(screen.getByText('Pause'))
  await waitFor(() => expect(screen.getByText('Resume')).toBeTruthy())
  expect(calls.find((c) => c.method === 'POST' && c.path === '/api/agents/ag_1/pause')?.body).toBe(
    JSON.stringify({ reason: 'Paused from the phone app' }),
  )
})

test("B57.126: Home's cards draw the agent's card, named as the agent, and open its screen, where its card is a row (B61.85)", async () => {
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockBff()
  await renderRouter('./src/app', { initialUrl: '/money' })
  expect(await screen.findByRole('link', { name: "Researcher's agent card" })).toBeTruthy()
  expect(screen.getByRole('link', { name: "Buyer's agent card" })).toBeTruthy()

  await fireEvent.press(screen.getByRole('link', { name: "Researcher's agent card" }))
  await fireEvent.press(await screen.findByRole('button', { name: 'Researcher’s rules' }))
  expect(await screen.findByText('Spends at most $0.10 on one request.')).toBeTruthy()
  expect(screen.getByRole('button', { name: /Researcher’s card/ })).toBeTruthy()
})

test("B61.85: the agent's screen opens on its face, with its name and Running or Paused, as Pocket Live draws it", async () => {
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockBff()
  await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })
  const head = await screen.findByTestId('agent-head')
  expect(within(head).getByLabelText('Researcher agent')).toBeTruthy()
  expect(within(head).getByRole('header', { name: 'Researcher' })).toBeTruthy()
  expect(within(head).getByText('Running')).toBeTruthy()
  expect(screen.queryByText('Active.')).toBeNull()
  await fireEvent.press(screen.getByText('Pause'))
  await waitFor(() => expect(within(screen.getByTestId('agent-head')).getByText('Paused')).toBeTruthy())
})

const lastSnapshot = () => mockSnapshots[mockSnapshots.length - 1]

// The 'widget' directive compiles a layout to its source; Android's widget runtime evaluates it with these as globals.
const layoutScope = { ...compose, ...modifiers, _jsx: jsx, _jsxs: jsxs, _Fragment: Fragment }
const androidLayout = new Function(...Object.keys(layoutScope), `return (${AgentsWidgetAndroid})`)(
  ...Object.values(layoutScope),
) as typeof AgentsWidgetAndroid

// The Android layout drawn from what the app pushed: each Button's target is what a tap sends the widget's provider.
const draw = () => {
  const buttons: { label: string; target: string }[] = []
  const texts: string[] = []
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) return n.forEach(walk)
    if (typeof n === 'string') return void texts.push(n)
    if (!isValidElement<{ children?: ReactNode; target?: string }>(n)) return
    const before = texts.length
    walk(n.props.children)
    if (n.props.target) buttons.push({ label: texts.slice(before).join(''), target: n.props.target })
  }
  walk(androidLayout(lastSnapshot() as never, { colorScheme: 'dark', configuration: undefined }))
  return { buttons, texts }
}

// The iPhone's medium widget drawn from what the app pushed: each Link's destination is what a tap opens.
const drawIos = () => {
  const scope = { ...swiftUI, ...swiftModifiers, _jsx: jsx, _jsxs: jsxs, _Fragment: Fragment }
  const source = (jest.requireMock('expo-widgets') as { layouts: unknown[] }).layouts.find((l) => String(l).includes('VStack'))
  const layout = new Function(...Object.keys(scope), `return (${source})`)(...Object.values(scope))
  const links: { label: string; destination: string }[] = []
  const texts: string[] = []
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) return n.forEach(walk)
    if (typeof n === 'string') return void texts.push(n)
    if (!isValidElement<{ children?: ReactNode; destination?: string }>(n)) return
    const before = texts.length
    walk(n.props.children)
    if (n.props.destination) links.push({ label: texts.slice(before).join(''), destination: n.props.destination })
  }
  walk(layout(lastSnapshot(), { colorScheme: 'dark', widgetFamily: 'systemMedium' }))
  return { links, texts }
}

describe('B55.8 expired approvals', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })

  test('an expired approval reads Expired in the list and on its screen, and decided rows are dated when decided', async () => {
    mockBff({ approvals: [
      { id: 'apr_2', agent_id: 'ag_2', amount_ulxc: 2_000_000, model: '', status: 'expired', created_at: '2026-10-10T08:00:00Z' },
      { id: 'apr_3', agent_id: 'ag_2', amount_ulxc: 1_000_000, model: '', status: 'expired', created_at: '2026-10-11T08:00:00Z', decided_at: '2026-10-11T09:00:00Z' },
      { id: 'apr_4', agent_id: 'ag_1', amount_ulxc: 1_000_000, model: '', status: 'used', created_at: '2026-10-12T08:00:00Z', decided_at: '2026-10-14T08:00:00Z' },
    ] })
    await renderRouter('./src/app', { initialUrl: '/approvals' })
    expect(await screen.findByText('Expired · 10 Oct')).toBeTruthy()
    expect(screen.getByText('Approved and used · 14 Oct')).toBeTruthy()

    await renderRouter('./src/app', { initialUrl: '/approvals/apr_2' })
    expect(await screen.findByText(/^Expired (\d{1,2} [A-Z][a-z]{2}|today at \d\d:\d\d): nobody answered within 24 hours\. Nothing is waiting for you here\.$/)).toBeTruthy()
    expect(screen.getByText('Buyer’s request')).toBeTruthy()
    expect(screen.queryByText('Buyer is waiting for you')).toBeNull()

    await renderRouter('./src/app', { initialUrl: '/approvals/apr_3' })
    expect(await screen.findByText(/^Expired (\d{1,2} [A-Z][a-z]{2}|today at \d\d:\d\d): approved, but not used within 24 hours\. Nothing is waiting for you here\.$/)).toBeTruthy()
  })
})

describe('B55.20 decline on the phone', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    mockStore.set('talyvor.device-key', 'dk_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    mockPhone.reasons = []
  })

  test('Decline asks why, signs with Face ID and posts the assertion and the reason, then says what declining does', async () => {
    const calls = mockBff()
    await renderRouter('./src/app', { initialUrl: '/approvals/apr_1' })
    await fireEvent.press(await screen.findByRole('button', { name: 'Review: Buyer wants to use GPU hour' }))
    await fireEvent.press(await screen.findByRole('button', { name: 'Decline' }))
    await fireEvent.changeText(screen.getByLabelText('Why (optional, the agent sees it)'), 'not this month')
    await fireEvent.press(screen.getByRole('button', { name: 'Decline' }))

    expect(await screen.findByText('Declined. Buyer’s request is refused, and the same request is refused without asking you for 24 hours.')).toBeTruthy()
    expect(mockPhone.reasons).toEqual(['Decline $0.20 for Buyer'])
    expect(JSON.parse(calls.find((c) => c.path === '/api/agents/approvals/apr_1/deny')!.body!)).toEqual({
      assertion: { device_id: 'dk_1', challenge: 'ch_apr_1', signature: 'signed:talyvor-device-v1:ch_apr_1' },
      reason: 'not this month',
    })
    expect(screen.queryByText('Deny')).toBeNull()
  })

  test('Cancel closes the reason and sends nothing', async () => {
    const calls = mockBff()
    await renderRouter('./src/app', { initialUrl: '/approvals/apr_1' })
    await fireEvent.press(await screen.findByRole('button', { name: 'Review: Buyer wants to use GPU hour' }))
    await fireEvent.press(await screen.findByRole('button', { name: 'Decline' }))
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('Why (optional, the agent sees it)')).toBeNull()
    expect(calls.some((c) => c.path.endsWith('/deny'))).toBe(false)
    expect(mockPhone.reasons).toEqual([])
  })

  test('a declined approval reads Declined in the Decided list and on its own screen', async () => {
    mockBff({ approvals: [{ id: 'apr_5', agent_id: 'ag_2', amount_ulxc: 2_000_000, model: '', status: 'denied', created_at: '2026-10-10T08:00:00Z', decided_at: '2026-10-11T09:00:00Z' }] })
    await renderRouter('./src/app', { initialUrl: '/approvals' })
    expect(await screen.findByText('Declined · 11 Oct')).toBeTruthy()
    expect(screen.queryByText(/Denied/)).toBeNull()

    await renderRouter('./src/app', { initialUrl: '/approvals/apr_5' })
    expect(await screen.findByText(/^Declined (\d{1,2} [A-Z][a-z]{2}|today at \d\d:\d\d)\. Nothing is waiting for you here\.$/)).toBeTruthy()
    expect(screen.queryByText(/Denied/)).toBeNull()
  })
})

describe('B57.66 Home', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const acc = (id: string, currency: string, balance_minor: number, agent_id = '') => ({ id, agent_id, currency, purpose: agent_id ? 'agent' : 'company', status: 'open', name: '', balance_minor, test_minor: 0, live_minor: balance_minor })
  const preq = { id: 'preq_1', status: 'pending_approval', summary: '', client: 'chat', totals: { USD: 18_000 }, items: [{ position: 1, payee_id: 'py_1', payee_name: 'Northwind Data', currency: 'USD', amount_minor: 18_000, reference: '', decision: 'needs_approval', reason: '' }], created_at: '2026-11-09T08:00:00Z' }

  test('Business and Hybrid: the account, each currency it holds, what waits, and each agent Running or Paused', async () => {
    mockBff({
      account: { account_type: 'business', money_kind: 'hybrid' },
      name: 'Northwind Studio',
      paused: true,
      requests: [preq],
      accounts: [acc('a1', 'USD', 1_840_000), acc('a2', 'EUR', 750_000), acc('a3', 'USDC', 14_000_000_000), acc('a4', 'USD', 620_000, 'ag_1'), acc('a5', 'USDC', 1_500_000_000, 'ag_1')],
    })
    await renderRouter('./src/app', { initialUrl: '/money' })
    expect(await screen.findByText('2 payments wait for your yes')).toBeTruthy()
    expect(within(screen.getByLabelText('Switch account. Northwind Studio, Business · Hybrid')).getByText('Business · Hybrid')).toBeTruthy()
    expect(screen.getByText('Your company’s total')).toBeTruthy()
    // Every account in view, the company's and each agent's, by currency.
    for (const [label, amount] of [['US dollar', '$24,600.00'], ['Euro', '€7,500.00'], ['USDC', '15,500.00']]) expect(within(screen.getByLabelText(`${label}, ${amount}`)).getByText(amount)).toBeTruthy()
    // The prepared payment is listed with the agents' requests, under the row that counts them.
    expect(screen.getByText('Chat prepared a payment to Northwind Data')).toBeTruthy()
    expect(screen.getByText('Buyer wants to use GPU hour')).toBeTruthy()
    // Running or Paused, never Active; an agent with accounts shows them, one without its balance dollars first.
    expect(screen.getByText('Your team’s agents')).toBeTruthy()
    expect(screen.getByText('Paused')).toBeTruthy()
    expect(screen.getByText('Running')).toBeTruthy()
    expect(screen.queryByText(/Active/)).toBeNull()
    expect(within(screen.getByLabelText('Researcher, paused')).getByText('$6,200.00')).toBeTruthy()
    expect(within(screen.getByLabelText('Researcher, paused')).getByText('1,500.00 USDC')).toBeTruthy()

    await fireEvent.press(screen.getByRole('link', { name: '2 payments wait for your yes' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Chats, 2 waiting', selected: true })).toBeTruthy())
  })

  test('Personal and Fiat: one currency is the total, a stablecoin is not drawn, and Pause every agent opens its screen', async () => {
    mockBff({ account: { account_type: 'personal', money_kind: 'fiat' }, name: 'Maya Lind', accounts: [acc('a1', 'USD', 240_000), acc('a2', 'USDC', 400_000_000)] })
    await renderRouter('./src/app', { initialUrl: '/money' })
    expect(await screen.findByText('1 payment waits for your yes')).toBeTruthy()
    expect(screen.getByLabelText('Switch account. Maya Lind, Personal · Fiat')).toBeTruthy()
    expect(screen.getByText('Your total')).toBeTruthy()
    expect(screen.getByLabelText('$2,400.00')).toBeTruthy()
    expect(screen.queryByText(/USDC/)).toBeNull()
    expect(screen.getByText('Your agents')).toBeTruthy()

    await fireEvent.press(screen.getByRole('link', { name: 'Pause every agent' }))
    expect(await screen.findByText('Pause every agent?')).toBeTruthy()
  })

  test('nothing waiting draws no waiting row; every agent paused says so, with no Pause every agent', async () => {
    mockBff({ approvals: [], allPaused: true })
    await renderRouter('./src/app', { initialUrl: '/money' })
    expect(await screen.findByText('Every agent is paused.')).toBeTruthy()
    expect(screen.getByText('Nothing they ask for is paid until you start them again.')).toBeTruthy()
    expect(screen.queryByText(/for your yes/)).toBeNull()
    expect(screen.queryByText('Pause every agent')).toBeNull()
  })

  test('a failed read says what failed and that nothing changed, and Try again reads again', async () => {
    const start: { accounts: unknown[] | 'fail' } = { accounts: 'fail' }
    const calls = mockBff(start)
    await renderRouter('./src/app', { initialUrl: '/money' })
    expect(await screen.findByText('We couldn’t read your balances. Nothing changed.')).toBeTruthy()
    start.accounts = [acc('a1', 'GBP', 156_000)]
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('£1,560.00')).toBeTruthy()
    expect(calls.filter((c) => c.path === '/api/money/accounts')).toHaveLength(2)
  })
})

describe('B55.27 money dollars first', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })

  // B61.15: an agent's credit is not drawn, so an agent with no currency account shows no figure on its row.
  test('Home writes the request waiting in dollars by the peg, and no agent credit', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/money' })
    expect(await screen.findByText('$0.20')).toBeTruthy()
    expect(screen.queryByLabelText('$1.25')).toBeNull()
    expect(screen.queryByLabelText('$0.30')).toBeNull()
  })

  test('Home says Reading… for the request while the peg cannot be read, and never LXC', async () => {
    const calls = mockBff({ usdPerLXC: 0 })
    await renderRouter('./src/app', { initialUrl: '/money' })
    await waitFor(() => expect(calls.some((c) => c.path === '/api/lxc/topup-options')).toBe(true))
    expect((await screen.findAllByText('Reading…')).length).toBeGreaterThan(0)
    expect(screen.queryByText(/LXC/)).toBeNull()
  })
})

describe('B41.35 home-screen widget', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    mockStore.set('talyvor.device-key', 'dk_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    mockSnapshots.length = 0
  })

  test("tapping Pause on an agent's widget pauses it in Lens and the widget then reads paused", async () => {
    const calls = mockBff()
    await renderRouter('./src/app', { initialUrl: '/money' })
    await waitFor(() => expect(lastSnapshot()?.agents.find((a) => a.id === 'ag_1')?.paused).toBe(false))
    const pauseUrl = lastSnapshot().agents.find((a) => a.id === 'ag_1')!.pauseUrl
    expect(pauseUrl).toMatch(/^talyvor:\/\/widget\?do=pause&agent=ag_1&t=uuid-\d+$/)

    // What iOS opens when the widget's Pause is tapped.
    await renderRouter('./src/app', { initialUrl: pauseUrl.replace('talyvor://', '/') })
    expect(await screen.findByText('Resume with Face ID')).toBeTruthy()
    expect(calls.find((c) => c.method === 'POST' && c.path === '/api/agents/ag_1/pause')?.body).toBe(
      JSON.stringify({ reason: 'Paused from the home-screen widget' }),
    )
    expect(lastSnapshot().agents.find((a) => a.id === 'ag_1')?.paused).toBe(true)
  })

  test("on Android, the widget's Pause opens the same token-checked link and the widget then reads Paused", async () => {
    // As on main, with the peg unread: once it is read the session draws again and the widget's Pause is sent twice
    // (filed in FOUND.md, 15 Nov).
    const calls = mockBff({ usdPerLXC: 0 })
    await renderRouter('./src/app', { initialUrl: '/money' })
    await waitFor(() => expect(lastSnapshot()?.agents.find((a) => a.id === 'ag_1')?.paused).toBe(false))
    const pause = draw().buttons.find((b) => b.label === 'Pause')!
    expect(pause.target).toBe(lastSnapshot().agents.find((a) => a.id === 'ag_1')!.pauseUrl)

    // TalyvorAgentsProvider opens a talyvor:// target as a link into the app.
    await renderRouter('./src/app', { initialUrl: pause.target.replace('talyvor://', '/') })
    expect(await screen.findByText('Resume with Face ID')).toBeTruthy()
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/api/agents/ag_1/pause')).toHaveLength(1)
    const after = draw()
    expect(after.texts).toContain('Paused')
    expect(after.buttons.find((b) => b.label === 'Resume')?.target).toBe('talyvor://agents/ag_1?open=resume')
  })

  // B61.44 — the Android layout, drawn from what Home pushed: the company's £1,000.00 as Home's total, no agent credit, no Fund.
  test('the widget draws the accounts’ total and no agent credit or Fund', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/money' })
    await waitFor(() => expect(lastSnapshot()?.total).toBe('£1,000.00'))
    const { texts, buttons } = draw()
    expect(texts).toEqual(expect.arrayContaining(['YOUR COMPANY’S TOTAL', '£1,000.00']))
    expect(texts.join(' ')).not.toMatch(/\$|LXC/)
    expect(buttons.map((b) => b.label)).toEqual(expect.arrayContaining(['Pause', 'Add money']))
    expect(buttons.map((b) => b.label)).not.toContain('Fund')
  })

  // B61.96 — the iPhone widget names the same action as the agent's page: Add money, never Fund.
  test("the iPhone widget's Add money opens the agent's Add money sheet", async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/money' })
    await waitFor(() => expect(lastSnapshot()?.agents.length).toBeGreaterThan(0))
    const { links, texts } = drawIos()
    expect(links.find((l) => l.label === 'Add money')?.destination).toBe('talyvor://agents/ag_1?open=fund')
    expect(texts).not.toContain('Fund')
  })

  // B57.77 — as Pocket's p-widget: a paused agent's Resume opens its screen with the resume sheet, so Face ID decides.
  test("the widget's Resume opens the agent's screen with its resume sheet, and resumes nothing by itself", async () => {
    const calls = mockBff({ paused: true })
    await renderRouter('./src/app', { initialUrl: '/money' })
    await waitFor(() => expect(lastSnapshot()?.agents.find((a) => a.id === 'ag_1')?.paused).toBe(true))
    const { texts, buttons } = draw()
    expect(texts).toEqual(expect.arrayContaining(['Researcher', 'Paused', 'Buyer', 'Running']))
    const resume = buttons.find((b) => b.label === 'Resume')!
    expect(resume.target).toBe('talyvor://agents/ag_1?open=resume')

    await renderRouter('./src/app', { initialUrl: resume.target.replace('talyvor://', '/') })
    expect(await screen.findByText('Resume Researcher?')).toBeTruthy()
    expect(calls.some((c) => c.method === 'POST' && c.path.startsWith('/api/agents/ag_1/resume'))).toBe(false)
  })

  // B57.77 — Add money opens the agent's Add money sheet; the sheet's own review moves the money, never the widget's tap.
  test("the widget's Add money opens the agent's Add money sheet and moves nothing by itself", async () => {
    const calls = mockBff()
    await renderRouter('./src/app', { initialUrl: '/money' })
    await waitFor(() => expect(lastSnapshot()?.agents.length).toBeGreaterThan(0))
    const fund = draw().buttons.filter((b) => b.label === 'Add money')[0]
    expect(fund.target).toBe('talyvor://agents/ag_1?open=fund')

    await renderRouter('./src/app', { initialUrl: fund.target.replace('talyvor://', '/') })
    expect(await screen.findByText('Add money to Researcher')).toBeTruthy()
    expect(calls.some((c) => c.method === 'POST' && /fund|transfer|move/.test(c.path))).toBe(false)
  })

  test('a pause link that did not come from the widget changes nothing', async () => {
    const calls = mockBff()
    await renderRouter('./src/app', { initialUrl: '/widget?do=pause&agent=ag_1&t=forged' })
    expect(await screen.findByText('This link did not come from your Talyvor widget, so nothing changed.')).toBeTruthy()
    expect(calls.some((c) => c.path.endsWith('/pause'))).toBe(false)
  })

  test('pinning puts only that agent on the widget', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })
    await fireEvent.press(await screen.findByRole('switch', { name: 'Pinned to your home-screen widget' }))
    await waitFor(() => expect(lastSnapshot()?.agents.map((a) => a.id)).toEqual(['ag_1']))
  })

  test('B41.203: a pinned payee shows on the widget, its tap opens the payment screen, and only that screen pays', async () => {
    const calls = mockBff()
    await renderRouter('./src/app', { initialUrl: '/payees/py_1' })
    await fireEvent.press(await screen.findByRole('switch', { name: 'Pinned to your home-screen widget' }))
    await waitFor(() => expect(lastSnapshot()?.payees).toEqual([{ id: 'py_1', name: 'Acme Hosting', last: '£25.00 on 3 Oct', openUrl: 'talyvor://payees/py_1' }]))
    const pay = draw().buttons.find((b) => b.label === 'Pay')!
    expect(pay.target).toBe('talyvor://payees/py_1')

    // The widget's tap opens the payment screen for that payee and pays nothing.
    await renderRouter('./src/app', { initialUrl: pay.target.replace('talyvor://', '/') })
    expect(await screen.findByText('Acme Hosting')).toBeTruthy()
    expect(screen.queryByText(/test money|preview/i)).toBeNull()
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/money/payments')).toBe(false)

    await fireEvent.changeText(screen.getByLabelText('Amount in GBP'), '12.5')
    await fireEvent.changeText(screen.getByLabelText('Reference'), 'October')
    await fireEvent.press(screen.getByRole('button', { name: 'Pay £12.50' }))
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('£12.50 to Acme Hosting is on its way.')).toBeTruthy()
    const sent = calls.filter((c) => c.method === 'POST' && c.path === '/api/money/payments')
    expect(sent).toHaveLength(1)
    expect(JSON.parse(sent[0].body!)).toEqual({
      account_id: 'acc_gbp',
      payee_id: 'py_1',
      amount_minor: 1250,
      currency: 'GBP',
      reference: 'October',
      idempotency_key: expect.stringMatching(/^uuid-\d+$/),
      assertion: { device_id: 'dk_1', challenge: 'ch_pay_1', signature: 'signed:talyvor-device-v1:ch_pay_1' },
    })
  })

})

describe('B55.5 Resume signed with Face ID', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    mockPhone.face = true
    mockPhone.reasons = []
  })
  // The screen's Resume with Face ID opens the sheet; the sheet's, the last one so named, signs.
  const inSheet = () => screen.getAllByText('Resume with Face ID').at(-1)!
  const resumes = (calls: ReturnType<typeof mockBff>) => calls.filter((c) => c.method === 'POST' && c.path.startsWith('/api/agents/ag_1/resume'))

  test("with the phone's key on, Resume asks first, then signs the resume challenge and sends the assertion", async () => {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    const calls = mockBff({ paused: true })
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })

    await fireEvent.press(await screen.findByText('Resume with Face ID'))
    expect(screen.getByText('Resume Researcher?')).toBeTruthy()
    expect(screen.getByText('Its requests and payments are served again, within its rules.')).toBeTruthy()
    expect(resumes(calls)).toEqual([])
    await fireEvent.press(inSheet())

    expect(await within(await screen.findByTestId('agent-head')).findByText('Running')).toBeTruthy()
    expect(resumes(calls).map((c) => c.path)).toEqual(['/api/agents/ag_1/resume-challenge', '/api/agents/ag_1/resume'])
    expect(JSON.parse(resumes(calls)[1].body!)).toEqual({ assertion: { device_id: 'dev_1', challenge: 'ch_resume_1', signature: 'signed:talyvor-device-v1:ch_resume_1' } })
    expect(mockPhone.reasons).toEqual(['Resume Researcher'])
  })

  test('Not now, and a cancelled Face ID, send no resume', async () => {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    mockPhone.face = false
    const calls = mockBff({ paused: true })
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })

    await fireEvent.press(await screen.findByText('Resume with Face ID'))
    await fireEvent.press(screen.getByText('Not now'))
    expect(screen.queryByText('Resume Researcher?')).toBeNull()
    await fireEvent.press(screen.getByText('Resume with Face ID'))
    await fireEvent.press(inSheet())

    expect(await screen.findByText('Nothing changed. You can try again.')).toBeTruthy()
    expect(resumes(calls).map((c) => c.path)).toEqual(['/api/agents/ag_1/resume-challenge'])
  })

  test("a signed resume Lens refuses shows words, never Lens's own sentence", async () => {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    mockBff({ paused: true, refuseSigned: true })
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })

    await fireEvent.press(await screen.findByText('Resume with Face ID'))
    await fireEvent.press(inSheet())
    expect(await screen.findByText('Nothing changed. You can try again.')).toBeTruthy()
    expect(screen.queryByText('Device key revoked.')).toBeNull()
  })

  test('a resume after the session ended says to sign in again, then try again', async () => {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    mockBff({ paused: true, sessionEnded: true })
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })

    await fireEvent.press(await screen.findByText('Resume with Face ID'))
    await fireEvent.press(inSheet())
    expect(await screen.findByText('Nothing changed. Sign in again, then try again.')).toBeTruthy()
  })

  test("with the phone's key off, a resume Lens refuses unsigned says where to do it", async () => {
    const calls = mockBff({ paused: true })
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })

    await fireEvent.press(await screen.findByText('Resume'))
    expect(await screen.findByText('Resume Researcher on the web with your passkey, or turn on Approve with Face ID on this phone.')).toBeTruthy()
    expect(resumes(calls).map((c) => [c.path, c.body])).toEqual([['/api/agents/ag_1/resume', undefined]])
  })

  test("with the phone's key made in another workspace, a resume is sent unsigned and says where to do it", async () => {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_other')
    const calls = mockBff({ paused: true })
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })

    await fireEvent.press(await screen.findByText('Resume'))
    expect(await screen.findByText('Resume Researcher on the web with your passkey, or turn on Approve with Face ID on this phone.')).toBeTruthy()
    expect(resumes(calls).map((c) => [c.path, c.body])).toEqual([['/api/agents/ag_1/resume', undefined]])
    expect(mockPhone.reasons).toEqual([])
  })

  test('while every agent is paused, resuming one says it waits for every agent to start again', async () => {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    mockBff({ paused: true, allPaused: true })
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })

    await fireEvent.press(await screen.findByText('Resume with Face ID'))
    await fireEvent.press(inSheet())
    expect(await screen.findByText('Researcher runs when you start every agent again. Until then it stays paused with every agent.')).toBeTruthy()
  })
})

describe('B57.70 an agent’s screen', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    mockPhone.face = true
    mockPhone.reasons = []
    mockSnapshots.length = 0
  })
  const onKey = () => {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
  }

  test('this month’s spend from its one read, what waits for it with Review, its balance and Running', async () => {
    const waiting = { id: 'apr_9', agent_id: 'ag_1', amount_ulxc: 3_400_000, model: '', payee: { kind: 'outside', id: 'py_1', name: 'Acme Hosting' }, status: 'pending', created_at: '2026-10-17T08:00:00Z' }
    const calls = mockBff({ agentApprovals: [waiting] })
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })
    expect(await screen.findByText('Spent this month: $0.40')).toBeTruthy()
    expect(calls.some((c) => c.path === '/api/agents/ag_1/summary')).toBe(true)
    expect(screen.queryByText(/Spent so far/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Review: Researcher wants to pay Acme Hosting' })).toBeTruthy()
    // B61.15: its balance is its currency accounts' (none here), never its credit.
    expect(screen.queryByLabelText('$1.25')).toBeNull()
    expect(screen.getByText('Running.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Statement' })).toBeTruthy()
  })

  test('a frozen card says so; paused with every agent says so, and Start them with Face ID starts them signed', async () => {
    onKey()
    const calls = mockBff({ allPaused: true, cardFrozen: true })
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })
    expect(await screen.findByText('Paused with every agent.')).toBeTruthy()
    expect(screen.getByText('Its card is frozen: every purchase on it is refused.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()

    await fireEvent.press(screen.getByRole('button', { name: 'Start them with Face ID' }))
    expect(await screen.findByText('Start every agent again?')).toBeTruthy()
    await fireEvent.press(screen.getAllByRole('button', { name: 'Start them with Face ID' }).at(-1)!)
    expect(await screen.findByText('Running.')).toBeTruthy()
    const started = calls.filter((c) => c.method === 'POST' && c.path.startsWith('/api/agents/resume-all'))
    expect(started.map((c) => c.path)).toEqual(['/api/agents/resume-all/challenge', '/api/agents/resume-all'])
    expect(JSON.parse(started[1].body!)).toEqual({ assertion: { device_id: 'dev_1', challenge: 'ch_resume_all', signature: 'signed:talyvor-device-v1:ch_resume_all' } })
  })

  test('the pin switch puts it on the home-screen widget, and the credit is never funded from it', async () => {
    const calls = mockBff()
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })
    const pin = await screen.findByRole('switch', { name: 'Pinned to your home-screen widget' })
    expect(pin.props.accessibilityState.checked).toBe(false)
    await fireEvent.press(pin)
    await waitFor(() => expect(lastSnapshot()?.agents.map((a) => a.id)).toEqual(['ag_1']))
    expect(screen.getByRole('switch', { name: 'Pinned to your home-screen widget' }).props.accessibilityState.checked).toBe(true)

    // B61.15: Fund moved credit, which is the parked gateway's, so the screen has no Fund.
    expect(screen.queryByText('Fund')).toBeNull()
    expect(screen.queryByText(/Not yet given to an agent/)).toBeNull()
    expect(calls.some((c) => c.path === '/api/agents/ag_1/fund')).toBe(false)
  })
})

describe('B55.25 a payment from the phone confirms with Face ID', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    mockStore.set('talyvor.device-key', 'dk_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    mockPhone.face = true
    mockPhone.reasons = []
    mockPhone.gone = false
  })
  const posted = (calls: ReturnType<typeof mockBff>) => calls.filter((c) => c.method === 'POST' && c.path === '/api/money/payments')
  const challenged = (calls: ReturnType<typeof mockBff>) => calls.filter((c) => c.method === 'POST' && c.path === '/api/money/payments/challenge')

  async function typePayment(payee: string) {
    await renderRouter('./src/app', { initialUrl: `/payees/${payee}` })
    await fireEvent.changeText(await screen.findByLabelText('Amount in GBP'), '12.5')
    await fireEvent.changeText(screen.getByLabelText('Reference'), 'October')
    await fireEvent.press(screen.getByRole('button', { name: 'Pay £12.50' }))
  }

  test('Pay sends nothing; a cancelled check sends nothing; a passing check posts once with its idempotency key', async () => {
    const calls = mockBff()
    await typePayment('py_1')
    expect(await screen.findByText('Pay Acme Hosting £12.50?')).toBeTruthy()
    expect(screen.getAllByText('The company · GBP')).toHaveLength(2) // the From field and the confirm step
    expect(screen.getByText('October')).toBeTruthy()
    expect(posted(calls)).toHaveLength(0)

    mockPhone.face = false
    await fireEvent.press(screen.getByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('Nothing was paid.')).toBeTruthy()
    expect(mockPhone.reasons).toEqual(['Pay Acme Hosting £12.50'])
    expect(posted(calls)).toHaveLength(0)

    mockPhone.face = true
    await fireEvent.press(screen.getByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('£12.50 to Acme Hosting is on its way.')).toBeTruthy()
    expect(posted(calls)).toHaveLength(1)
    expect(JSON.parse(posted(calls)[0].body!).idempotency_key).toMatch(/^uuid-\d+$/)
  })

  test('B54.36: the payment carries Face ID’s signature over the challenge Lens gave for that exact payment', async () => {
    const calls = mockBff()
    await typePayment('py_1')
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('£12.50 to Acme Hosting is on its way.')).toBeTruthy()
    expect(challenged(calls)).toHaveLength(1)
    const { assertion, ...payment } = JSON.parse(posted(calls)[0].body!)
    expect(JSON.parse(challenged(calls)[0].body!)).toEqual(payment)
    expect(payment).toMatchObject({ account_id: 'acc_gbp', payee_id: 'py_1', amount_minor: 1250, currency: 'GBP', reference: 'October' })
    expect(assertion).toEqual({ device_id: 'dk_1', challenge: 'ch_pay_1', signature: 'signed:talyvor-device-v1:ch_pay_1' })
  })

  test('B54.36: changing the From account changes the idempotency key; trying again unchanged keeps it', async () => {
    const calls = mockBff()
    globalThis.fetch = ((f) => async (url: string, init: RequestInit = {}) =>
      url.endsWith('/api/money/accounts')
        ? new Response(JSON.stringify({ accounts: [
            { id: 'acc_gbp', currency: 'GBP', purpose: 'company', status: 'open', name: 'The company · GBP', balance_minor: 100_000, test_minor: 0, live_minor: 100_000 },
            { id: 'acc_gbp_2', currency: 'GBP', purpose: 'company', status: 'open', name: 'Payroll · GBP', balance_minor: 50_000, test_minor: 0, live_minor: 50_000 },
          ] }))
        : f(url, init))(globalThis.fetch) as typeof fetch
    await typePayment('py_1')
    mockPhone.face = false
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('Nothing was paid.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Pay with Face ID' }))
    await waitFor(() => expect(challenged(calls)).toHaveLength(2))
    const asked = () => challenged(calls).map((c) => JSON.parse(c.body!))
    expect(asked()[1].idempotency_key).toBe(asked()[0].idempotency_key)

    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }))
    await fireEvent.press(await screen.findByRole('button', { name: /^From The company · GBP/ }))
    await fireEvent.press(await screen.findByRole('button', { name: 'Payroll · GBP, £500.00' }))
    await fireEvent.press(screen.getByRole('button', { name: 'Pay £12.50' }))
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay with Face ID' }))
    await waitFor(() => expect(challenged(calls)).toHaveLength(3))
    expect(asked()[2].account_id).toBe('acc_gbp_2')
    expect(asked()[2].idempotency_key).not.toBe(asked()[0].idempotency_key)
    expect(posted(calls)).toHaveLength(0)
  })

  test('B54.36: a key a new Face ID made unusable says how to turn approving on again, and sends nothing', async () => {
    const calls = mockBff()
    mockPhone.gone = true
    await typePayment('py_1')
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('Face ID changed on this phone, so its key no longer works. Turn approving on again in Approvals, then try again.')).toBeTruthy()
    expect(posted(calls)).toHaveLength(0)
    // The phone forgets the dead key, so Approvals offers Turn on again.
    await waitFor(() => expect(mockStore.has('talyvor.device-key')).toBe(false))
  })

  test('Cancel closes the confirm step and sends nothing', async () => {
    const calls = mockBff()
    await typePayment('py_1')
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText('Pay Acme Hosting £12.50?')).toBeNull())
    expect(mockPhone.reasons).toEqual([])
    expect(posted(calls)).toHaveLength(0)
  })

  test('B57.72: without this phone’s key the step offers Approvals on this phone in place of Pay with Face ID, and nothing is checked or sent', async () => {
    const calls = mockBff()
    mockStore.delete('talyvor.device-key')
    await typePayment('py_1')
    expect(await screen.findByText('Turn on Approve with Face ID on this phone first: Talyvor asks for Face ID before each payment from this phone.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Pay with Face ID' })).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: 'Approvals on this phone' }))
    expect(await screen.findByRole('button', { name: 'Turn on' })).toBeTruthy()
    expect(mockPhone.reasons).toEqual([])
    expect(challenged(calls)).toHaveLength(0)
    expect(posted(calls)).toHaveLength(0)
  })

  test('a first payment needs both answers, and a Yes also the box', async () => {
    const calls = mockBff()
    await typePayment('py_2')
    expect(await screen.findByText('Pay Kite Accounting £12.50?')).toBeTruthy()
    const payWithFace = (disabled: boolean) => screen.getByRole('button', { name: 'Pay with Face ID', disabled })
    expect(payWithFace(true)).toBeTruthy()

    await fireEvent.press(screen.getByRole('button', { name: 'Were you told to pay urgently? No' }))
    expect(payWithFace(true)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Did the bank details arrive by email or chat? Yes' }))
    expect(await screen.findByText(/^Stop and check\. This could be a scam\./)).toBeTruthy()
    expect(screen.getByText(/call Kite Accounting on a number you already have/)).toBeTruthy()
    expect(payWithFace(true)).toBeTruthy()

    await fireEvent.press(screen.getByRole('checkbox', { name: 'I have checked the details with Kite Accounting directly and still want to pay.' }))
    await fireEvent.press(payWithFace(false))
    await waitFor(() => expect(posted(calls)).toHaveLength(1))
    expect(JSON.parse(posted(calls)[0].body!).payee_id).toBe('py_2')
  })

  test('the result says Paid when Lens completes it, and not paid with its detail when it fails', async () => {
    mockBff()
    const pay = (status: string, detail?: string) =>
      (globalThis.fetch = ((f) => async (url: string, init: RequestInit = {}) =>
        init.method === 'POST' && url.endsWith('/api/money/payments')
          ? new Response(JSON.stringify({ id: 'pm_3', payee_id: 'py_1', payee_name: 'Acme Hosting', amount_minor: 1250, currency: 'GBP', reference: 'October', status, detail, created_at: '2026-10-17T10:00:00Z' }))
          : f(url, init))(globalThis.fetch) as typeof fetch)
    pay('completed')
    await typePayment('py_1')
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('Paid Acme Hosting £12.50.')).toBeTruthy()

    mockBff()
    pay('failed', 'the payee’s bank refused it')
    await typePayment('py_1')
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('£12.50 to Acme Hosting was not paid: the payee’s bank refused it.')).toBeTruthy()
  })
})

describe('B57.72 Pay and a payee', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    mockStore.set('talyvor.device-key', 'dk_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    mockPhone.face = true
    mockPhone.reasons = []
    mockPhone.gone = false
  })
  const posted = (calls: ReturnType<typeof mockBff>) => calls.filter((c) => c.method === 'POST' && c.path === '/api/money/payments')
  const today = new Date().toISOString()
  const prepared = (status = 'pending_approval', pay_status?: string) => ({
    id: 'preq_k',
    status,
    summary: '',
    client: 'chat',
    totals: { GBP: 18_000 },
    items: [{ position: 1, payee_id: 'py_2', payee_name: 'Kite Accounting', currency: 'GBP', amount_minor: 18_000, reference: 'Invoice 1042', decision: 'needs_approval', reason: 'first payment to this payee', pay_status }],
    created_at: today,
  })
  /** The BFF with one route answered differently; every call is still recorded. */
  const answer = (route: (url: string, init: RequestInit) => Response | undefined) =>
    (globalThis.fetch = ((f) => async (url: string, init: RequestInit = {}) => {
      const recorded = await f(url, init)
      return route(url, init) ?? recorded
    })(globalThis.fetch) as typeof fetch)

  test('Pay lists the saved payees, each with its last payment and to its screen, and says where payees are added', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/pay' })
    expect(await screen.findByText('£25.00 on 3 Oct')).toBeTruthy()
    expect(screen.getByText('Not paid yet')).toBeTruthy()
    expect(screen.getByText('Payees are added in Talyvor on the web.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('link', { name: 'Pay Kite Accounting' }))
    expect(await screen.findByRole('button', { name: 'Back' })).toBeTruthy()
    expect(screen.getByText('Kite Accounting')).toBeTruthy()
  })

  test('From is one field that opens the open accounts with their balances; Pay names the amount in the account’s currency', async () => {
    mockBff()
    answer((url) =>
      url.endsWith('/api/money/accounts')
        ? new Response(JSON.stringify({ accounts: [
            { id: 'acc_gbp', currency: 'GBP', purpose: 'company', status: 'open', name: 'The company · GBP', balance_minor: 100_000, test_minor: 0, live_minor: 100_000 },
            { id: 'acc_usd', currency: 'USD', purpose: 'company', status: 'open', name: 'The company · USD', balance_minor: 320_000, test_minor: 0, live_minor: 320_000 },
            { id: 'acc_old', currency: 'EUR', purpose: 'company', status: 'closed', name: 'Old · EUR', balance_minor: 0, test_minor: 0, live_minor: 0 },
          ] }))
        : undefined,
    )
    await renderRouter('./src/app', { initialUrl: '/payees/py_1' })
    expect(await screen.findByText('Last payment: £25.00 on 3 Oct')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^The company · USD/ })).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: 'From The company · GBP, £1,000.00' }))
    expect(screen.getByRole('button', { name: 'The company · GBP, £1,000.00' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Old · EUR/ })).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: 'The company · USD, $3,200.00' }))
    await fireEvent.changeText(await screen.findByLabelText('Amount in USD'), '450')
    expect(screen.getByRole('button', { name: 'Pay $450.00' })).toBeTruthy()
  })

  test('the confirm step carries the reference’s lines; after paying, the result says where it was sent from', async () => {
    const calls = mockBff()
    answer((url, init) =>
      init.method === 'POST' && url.endsWith('/api/money/payments')
        ? new Response(JSON.stringify({ id: 'pm_3', payee_id: 'py_2', payee_name: 'Kite Accounting', amount_minor: 45_000, currency: 'GBP', reference: 'November bookkeeping', status: 'completed', created_at: today }))
        : undefined,
    )
    await renderRouter('./src/app', { initialUrl: '/payees/py_2' })
    expect(await screen.findByText('Not paid yet')).toBeTruthy()
    await fireEvent.changeText(screen.getByLabelText('Amount in GBP'), '450')
    await fireEvent.changeText(screen.getByLabelText('Reference'), 'November bookkeeping')
    await fireEvent.press(screen.getByRole('button', { name: 'Pay £450.00' }))
    expect(await screen.findByText('Pay Kite Accounting £450.00?')).toBeTruthy()
    expect(screen.getByText('This is your first payment to Kite Accounting, so Talyvor asks two questions first.')).toBeTruthy()
    expect(screen.getByText('Face ID asks before anything is sent. A cancelled Face ID pays nothing.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Were you told to pay urgently? No' }))
    await fireEvent.press(screen.getByRole('button', { name: 'Did the bank details arrive by email or chat? No' }))
    await fireEvent.press(screen.getByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('Paid Kite Accounting £450.00.')).toBeTruthy()
    expect(screen.getByText('Sent today from the company’s account.')).toBeTruthy()
    expect(posted(calls)).toHaveLength(1)
  })

  test('a retry after a dropped answer sends the same idempotency key, so Lens pays once', async () => {
    const calls = mockBff()
    let drop = true
    answer((url, init) => {
      if (init.method !== 'POST' || !url.endsWith('/api/money/payments') || !drop) return undefined
      drop = false
      return new Response(JSON.stringify({ error: 'the payments service did not answer' }), { status: 503 })
    })
    await renderRouter('./src/app', { initialUrl: '/payees/py_1' })
    await fireEvent.changeText(await screen.findByLabelText('Amount in GBP'), '12.5')
    await fireEvent.press(screen.getByRole('button', { name: 'Pay £12.50' }))
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay with Face ID' }))
    await waitFor(() => expect(posted(calls)).toHaveLength(1))
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay with Face ID' }))
    expect(await screen.findByText('£12.50 to Acme Hosting is on its way.')).toBeTruthy()
    const keys = posted(calls).map((c) => JSON.parse(c.body!).idempotency_key)
    expect(keys).toHaveLength(2)
    expect(keys[1]).toBe(keys[0])
  })

  test('a payment prepared for the payee and still waiting offers Review it in place of Pay; once approved, the payee says it is paid', async () => {
    let request = prepared()
    const calls = mockBff({ requests: [request] })
    answer((url) => {
      if (url.endsWith('/api/money/payment-requests?status=pending_approval'))
        return new Response(JSON.stringify({ requests: request.status === 'pending_approval' ? [request] : [] }))
      if (url.endsWith('/api/money/payment-requests/preq_k')) return new Response(JSON.stringify(request))
      return undefined
    })
    await renderRouter('./src/app', { initialUrl: '/payees/py_2' })
    expect(await screen.findByText('Chat prepared this payment, and it waits for you.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull()
    await fireEvent.press(screen.getByRole('link', { name: 'Review it' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/api/money/payment-requests/preq_k')).toBe(true))

    request = prepared('approved', 'completed')
    await renderRouter('./src/app', { initialUrl: '/payees/py_2' })
    expect(await screen.findByText('Paid Kite Accounting £180.00.')).toBeTruthy()
    expect(screen.getByText('The payment Chat prepared, approved by you today.')).toBeTruthy()
    expect(screen.queryByText('Chat prepared this payment, and it waits for you.')).toBeNull()
    await fireEvent.changeText(screen.getByLabelText('Amount in GBP'), '180')
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull()
    expect(posted(calls)).toHaveLength(0)
  })

  // B61.116 — a payment out says its fee before it is sent: Lens's local allowance this month, through GET /api/plan.
  const withPlan = (left: number) =>
    answer((url) =>
      url.endsWith('/api/plan')
        ? new Response(JSON.stringify({ plan: 'business_studio', name: 'Studio', agents: 3, agents_used: 1, seats: 1,
            allowances: [{ allowance: 'local', free: 10, used: left < 0 ? 0 : 10 - left, left, fee_minor: { GBP: 20, EUR: 20, USD: 20 } }] }))
        : undefined,
    )

  test('while the plan has free payments left, the line under the amount says how many', async () => {
    mockBff()
    withPlan(3)
    await renderRouter('./src/app', { initialUrl: '/payees/py_1' })
    await fireEvent.changeText(await screen.findByLabelText('Amount in GBP'), '20')
    expect(await screen.findByText('Free. You have 3 free payments left this month.')).toBeTruthy()
    expect(screen.queryByText(/Total/)).toBeNull()
  })

  test('once they are used, it says Lens’s fee in the payment’s currency and the total with it', async () => {
    mockBff()
    withPlan(0)
    await renderRouter('./src/app', { initialUrl: '/payees/py_1' })
    await fireEvent.changeText(await screen.findByLabelText('Amount in GBP'), '20')
    // B57.189 — drawn as p-pay-kite's review sheet draws its Fee row: the label, then the figure, under the amount and in the confirm step.
    expect(await screen.findByLabelText('Fee £0.20')).toBeTruthy()
    expect(screen.getByLabelText('Total £20.20')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Pay £20.00' }))
    expect(await screen.findByText('Pay Acme Hosting £20.00?')).toBeTruthy()
    expect(screen.getAllByLabelText('Fee £0.20')).toHaveLength(2)
    expect(screen.getAllByLabelText('Total £20.20')).toHaveLength(2)
  })

  test('on a plan with no limit, it says nothing about a fee', async () => {
    const calls = mockBff()
    withPlan(-1)
    await renderRouter('./src/app', { initialUrl: '/payees/py_1' })
    await fireEvent.changeText(await screen.findByLabelText('Amount in GBP'), '20')
    expect(await screen.findByRole('button', { name: 'Pay £20.00' })).toBeTruthy()
    expect(calls.some((c) => c.path === '/api/plan')).toBe(true)
    expect(screen.queryByText(/Fee|free payment/)).toBeNull()
  })
})

describe('B55.11 prepared payments on Home and Approvals', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const item = (over: object = {}) => ({ position: 1, payee_id: 'py_1', payee_name: 'Acme Hosting', currency: 'GBP', amount_minor: 4200, reference: 'November hosting', decision: 'needs_approval', reason: 'above the approval amount', rule: 'R-APPROVE-1', ...over })
  const preq = (over: object = {}) => ({ id: 'preq_1', status: 'pending_approval', summary: '', client: 'mcp:claude-desktop', totals: { GBP: 4200 }, items: [item()], created_at: '2026-11-09T08:00:00Z', ...over })
  const allText = () => screen.getAllByText(/./).map((t) => [t.props.children].flat().join('')).join('\n')

  test('Home and Approvals list a prepared payment above the agents’ requests, and it opens its approval card', async () => {
    const calls = mockBff({ requests: [preq()] })
    await renderRouter('./src/app', { initialUrl: '/money' })
    expect(await screen.findByText('Your assistant prepared a payment to Acme Hosting')).toBeTruthy()
    expect(screen.getByText('2 payments wait for your yes')).toBeTruthy()
    const texts = screen.getAllByText(/./).map((t) => [t.props.children].flat().join(''))
    expect(texts.findIndex((t) => t.startsWith('Your assistant prepared'))).toBeLessThan(texts.findIndex((t) => t.startsWith('Buyer wants to use')))
    expect(screen.getByText('November hosting · asked 9 Nov · £42.00')).toBeTruthy()

    await renderRouter('./src/app', { initialUrl: '/approvals' })
    await fireEvent.press(await screen.findByRole('button', { name: 'Review: Your assistant prepared a payment to Acme Hosting' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/api/money/payment-requests/preq_1')).toBe(true))
    expect(await screen.findByRole('button', { name: 'Decline' })).toBeTruthy()
  })

  test('Decline asks first, Keep it sends nothing, and Decline posts /cancel once and says so', async () => {
    const calls = mockBff({ requests: [preq()] })
    const cancels = () => calls.filter((c) => c.method === 'POST' && c.path === '/api/money/payment-requests/preq_1/cancel')
    await renderRouter('./src/app', { initialUrl: '/approve/preq_1' })
    await fireEvent.press(await screen.findByRole('button', { name: 'Decline' }))
    expect(await screen.findByText('Decline these payments?')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Keep it' }))
    await waitFor(() => expect(screen.queryByText('Decline these payments?')).toBeNull())
    expect(cancels()).toHaveLength(0)

    await fireEvent.press(screen.getByRole('button', { name: 'Decline' }))
    const confirm = await screen.findAllByRole('button', { name: 'Decline' })
    await fireEvent.press(confirm[confirm.length - 1])
    expect(await screen.findByText('Declined. Nothing waiting here will be paid.')).toBeTruthy()
    expect(cancels()).toHaveLength(1)
  })

  test('each item says where it stands in words, with no rule code and no mandate', async () => {
    mockBff({
      requests: [
        preq({
          status: 'approved',
          items: [
            item({ position: 1, payee_id: '', payee_name: '', listing_id: 'l_9', decision: 'needs_approval', pay_status: 'not_paid' }),
            item({ position: 2, decision: 'auto', rule: 'mandate:mdt_1', pay_status: 'completed' }),
            item({ position: 3, payee_name: 'Kite Accounting', payee_id: 'py_2', pay_status: 'held' }),
          ],
        }),
      ],
    })
    await renderRouter('./src/app', { initialUrl: '/approve/preq_1' })
    expect(await screen.findByText('l_9, £42.00: Not paid: a marketplace purchase is not paid from here yet.')).toBeTruthy()
    expect(screen.getByText('Acme Hosting, £42.00: Paid.')).toBeTruthy()
    expect(screen.getByText('Inside a permission you signed: paid without asking you.')).toBeTruthy()
    expect(screen.getByText('Kite Accounting, £42.00: Held for 24 hours, as Kite Accounting is a new payee.')).toBeTruthy()
    const text = allText()
    expect(text).not.toMatch(/\(|\)|R-APPROVE|mandate/i)
    expect(text).not.toContain('not_paid')
  })
})

// B57.74 — the approve screen as Pocket's p-approve-req draws it: Back, what it pays, from where and by whom, each payment
// as its own card, and Decline asking first in a sheet.
describe('B57.74 Approve payments', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const now = new Date()
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const preq = { id: 'preq_1', status: 'pending_approval', summary: '', client: 'chat', totals: { GBP: 18_000 }, items: [{ position: 1, payee_id: 'py_2', payee_name: 'Kite Accounting', currency: 'GBP', amount_minor: 18_000, reference: 'Invoice 1042', decision: 'needs_approval', reason: 'no permission you signed covers it' }], created_at: now.toISOString() }

  test('Close, the payment it asks for, from where and by whom, and the payment as its own card with why it asks', async () => {
    mockBff({ requests: [preq] })
    await renderRouter('./src/app', { initialUrl: '/approve/preq_1' })
    expect(await screen.findByText('Pay Kite Accounting £180.00')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
    expect(screen.getByText(`From the company’s account · prepared by Chat · today at ${clock}`)).toBeTruthy()
    // Saved as a payee, verified, and never paid before.
    expect(await screen.findByText('Known payee · Verified · First payment · Reference: Invoice 1042')).toBeTruthy()
    expect(screen.getByText('Asks for approval: no permission you signed covers it.')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Approve 1 payment with / })).toBeTruthy()
  })

  test('Decline asks in a sheet; Keep it sends nothing; Decline there cancels once, approves and pays nothing, and says so', async () => {
    const calls = mockBff({ requests: [preq] })
    const posts = (path: RegExp) => calls.filter((c) => c.method === 'POST' && path.test(c.path))
    await renderRouter('./src/app', { initialUrl: '/approve/preq_1' })
    await fireEvent.press(await screen.findByRole('button', { name: 'Decline' }))
    const sheet = await screen.findByTestId('decline-sheet')
    expect(within(sheet).getByText('Decline these payments?')).toBeTruthy()
    expect(within(sheet).getByText('Nothing waiting here is paid.')).toBeTruthy()
    await fireEvent.press(within(sheet).getByRole('button', { name: 'Keep it' }))
    await waitFor(() => expect(screen.queryByTestId('decline-sheet')).toBeNull())
    expect(posts(/\/cancel$/)).toHaveLength(0)

    await fireEvent.press(screen.getByRole('button', { name: 'Decline' }))
    await fireEvent.press(within(await screen.findByTestId('decline-sheet')).getByRole('button', { name: 'Decline' }))
    expect(await screen.findByText('Declined. Nothing waiting here will be paid.')).toBeTruthy()
    expect(posts(/^\/api\/money\/payment-requests\/preq_1\/cancel$/)).toHaveLength(1)
    expect(posts(/\/approval$|\/approve$|^\/api\/money\/payments/)).toEqual([])
    expect(screen.queryByRole('button', { name: /^Approve / })).toBeNull()
  })
})

describe('B57.68 Approvals', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const preq = { id: 'preq_1', status: 'pending_approval', summary: '', client: 'chat', totals: { USD: 18_000 }, items: [{ position: 1, payee_id: 'py_1', payee_name: 'Northwind Data', currency: 'USD', amount_minor: 18_000, reference: 'Invoice 1042', decision: 'needs_approval', reason: '' }], created_at: '2026-11-09T08:00:00Z' }
  const acme = { kind: 'outside', id: 'py_1', name: 'Acme Hosting' }
  const now = new Date()
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  test('Approvals, its label, what waits with Review, and each decision by agent and payee, dated when decided, dollars first', async () => {
    const calls = mockBff({
      usdPerLXC: 0.1,
      labels: 'sandbox',
      requests: [preq],
      approvals: [
        { id: 'apr_1', agent_id: 'ag_2', amount_ulxc: 900_000_000, model: '', payee: { kind: 'listing', id: 'l_1', name: 'Lead finder' }, status: 'pending', created_at: '2026-11-12T08:00:00Z' },
        { id: 'apr_5', agent_id: 'ag_2', amount_ulxc: 3_400_000_000, model: '', payee: acme, status: 'denied', created_at: '2026-10-10T08:00:00Z', decided_at: '2026-10-14T09:00:00Z' },
        { id: 'apr_6', agent_id: 'ag_1', amount_ulxc: 3_100_000_000, model: '', payee: acme, status: 'used', created_at: '2026-10-10T08:00:00Z', decided_at: now.toISOString() },
      ],
    })
    // B68.14 — Approvals is in Chats: its old link opens Chats.
    await renderRouter('./src/app', { initialUrl: '/approvals' })
    expect(await screen.findByRole('header', { name: 'Chats' })).toBeTruthy()
    expect(await screen.findAllByTestId('money-label-sandbox')).not.toHaveLength(0)

    expect(await screen.findByText('Buyer · Acme Hosting')).toBeTruthy()
    expect(screen.getByText('Declined · 14 Oct')).toBeTruthy()
    expect(screen.getByText('$340.00')).toBeTruthy()
    expect(screen.queryByText(/LXC/)).toBeNull()
    expect(screen.getByText('Researcher · Acme Hosting')).toBeTruthy()
    expect(screen.getByText(`Approved and paid · today at ${clock}`)).toBeTruthy()
    expect(screen.queryByText(/Denied/)).toBeNull()

    expect(screen.getByText('Invoice 1042 · asked 9 Nov · $180.00')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Review: Chat prepared a payment to Northwind Data' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/api/money/payment-requests/preq_1')).toBe(true))
  })

  test('B57.150: prepared payments decided sit with the agents’ decisions, newest first, and open their card', async () => {
    const paid = { ...preq, id: 'preq_paid', status: 'approved', decided_at: now.toISOString() }
    const declined = { ...preq, id: 'preq_no', status: 'cancelled', client: 'mcp:claude', totals: { USD: 4_200 }, items: [{ ...preq.items[0], payee_name: 'Acme Hosting', amount_minor: 4_200 }], decided_at: '2026-10-20T09:00:00Z' }
    const calls = mockBff({
      usdPerLXC: 0.1,
      decided: [declined, paid],
      approvals: [{ id: 'apr_5', agent_id: 'ag_2', amount_ulxc: 3_400_000_000, model: '', payee: acme, status: 'denied', created_at: '2026-10-10T08:00:00Z', decided_at: '2026-10-14T09:00:00Z' }],
    })
    await renderRouter('./src/app', { initialUrl: '/approvals' })
    expect(await screen.findByText('Chat · Northwind Data')).toBeTruthy()
    expect(screen.getByText(`Approved and paid · today at ${clock}`)).toBeTruthy()
    expect(screen.getByText('$180.00')).toBeTruthy()
    expect(screen.getByText('Your assistant · Acme Hosting')).toBeTruthy()
    expect(screen.getByText('Declined · 20 Oct')).toBeTruthy()
    expect(screen.getByText('$42.00')).toBeTruthy()
    // Newest decision first, whoever made the request.
    const titles = screen.getAllByText(/^(Chat|Your assistant|Buyer) · /).map((t) => t.props.children)
    expect(titles).toEqual(['Chat · Northwind Data', 'Your assistant · Acme Hosting', 'Buyer · Acme Hosting'])
    // Nothing is waiting: a decided request is never counted as one (B68.15: no row carries a tangerine count).
    expect(screen.queryAllByTestId('chat-count-waiting')).toHaveLength(0)

    await fireEvent.press(screen.getByText('Chat · Northwind Data'))
    await waitFor(() => expect(calls.some((c) => c.path === '/api/money/payment-requests/preq_paid')).toBe(true))
  })

  test('nothing waiting counts nothing, and this phone reads Off with Turn on', async () => {
    mockBff({ approvals: [] })
    await renderRouter('./src/app', { initialUrl: '/approvals' })
    expect(await screen.findAllByText('Ready. Add money to start')).toHaveLength(2)
    expect(screen.queryAllByTestId('chat-count-waiting')).toHaveLength(0)
    expect(await screen.findByText('This phone: Approve with Face ID')).toBeTruthy()
    expect(screen.getByText('Off. This phone has no key, so it cannot approve or decline.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Turn on' })).toBeTruthy()
  })
})

describe('B55.4 a browser waiting to approve payments too, in Pocket\'s sheet (B57.69)', () => {
  const enrolment = { id: 'enr_1', kind: 'passkey', name: 'Chrome on Mac', code: '042917', status: 'waiting', created_at: '2026-11-10T10:00:00Z', expires_at: '2026-11-10T10:10:00Z' }
  const asks = 'A browser asks to approve payments too.'
  const line = 'Let it in only if you are adding it now and its code is 042917.'
  const decisions = (calls: ReturnType<typeof mockBff>) => calls.filter((c) => c.method === 'POST' && c.path.startsWith('/api/agents/keys/enrolments/'))
  const sheet = () => screen.queryByTestId('key-enrolment-sheet')
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
    mockPhone.face = true
    mockPhone.reasons = []
  })
  const review = async () => {
    await renderRouter('./src/app', { initialUrl: '/approvals' })
    expect(await screen.findByText(asks)).toBeTruthy()
    expect(screen.getByText(line)).toBeTruthy()
    // On Approvals the browser waits as a row with Review; the decision is made only in the sheet.
    expect(screen.queryByText('Let it approve')).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: `Review: ${asks}` }))
    expect(sheet()).toBeTruthy()
  }

  test('Let it approve signs the enrolment challenge once with Face ID and posts the assertion', async () => {
    const calls = mockBff({ enrolments: [enrolment] })
    await review()
    const button = within(sheet()!).getByRole('button', { name: 'Let it approve' })
    await fireEvent.press(button)
    await fireEvent.press(button)

    expect(await screen.findByText('The browser can approve now')).toBeTruthy()
    expect(screen.getByText('Face ID signed for its new passkey.')).toBeTruthy()
    expect(sheet()).toBeNull()
    expect(decisions(calls).map((c) => c.path)).toEqual(['/api/agents/keys/enrolments/enr_1/challenge', '/api/agents/keys/enrolments/enr_1/approve'])
    expect(JSON.parse(decisions(calls)[1].body!)).toEqual({ assertion: { device_id: 'dev_1', challenge: 'ch_enr_1', signature: 'signed:talyvor-device-v1:ch_enr_1' } })
    expect(mockPhone.reasons).toEqual(['Let a browser approve payments'])
  })

  test('Not this one sends the decline, signing nothing', async () => {
    const calls = mockBff({ enrolments: [enrolment] })
    await review()
    await fireEvent.press(within(sheet()!).getByRole('button', { name: 'Not this one' }))

    expect(await screen.findByText('Not let in')).toBeTruthy()
    expect(screen.getByText('The browser was not added. Nothing changed.')).toBeTruthy()
    expect(sheet()).toBeNull()
    expect(decisions(calls).map((c) => c.path)).toEqual(['/api/agents/keys/enrolments/enr_1/decline'])
    expect(mockPhone.reasons).toEqual([])
  })

  test('a cancelled Face ID sends no decision and keeps the sheet open', async () => {
    const calls = mockBff({ enrolments: [enrolment] })
    mockPhone.face = false
    await review()
    await fireEvent.press(within(sheet()!).getByRole('button', { name: 'Let it approve' }))

    expect(await within(sheet()!).findByText(/^Nothing changed/)).toBeTruthy()
    expect(decisions(calls).filter((c) => !c.path.endsWith('/challenge'))).toEqual([])
    expect(screen.queryByText('The browser can approve now')).toBeNull()
  })
})

describe('B56.12 labels on the phone', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const preq = { id: 'preq_1', status: 'pending_approval', summary: '', client: 'mcp:claude-desktop', totals: { GBP: 4200 }, items: [{ position: 1, payee_id: 'py_1', payee_name: 'Acme Hosting', currency: 'GBP', amount_minor: 4200, reference: 'November hosting', decision: 'needs_approval', reason: 'above the approval amount' }], created_at: '2026-11-09T08:00:00Z' }

  // Each money screen, where it lands, the words that say it has loaded, and how many chips it draws: Home's top, its
  // prepared payment and its approval; one on every other screen, Chats' at its top (B57.68, B68.14).
  const screens: [string, string, string, number][] = [
    ['Home', '/money', 'Your team’s agents', 3],
    ['Chats', '/', 'Needs your yes · $0.20', 1],
    ['the approval sheet', '/approve/preq_1', 'Acme Hosting', 1],
    // Where a notification lands, the approval's row and its sheet, open over it (B57.67).
    ["an agent's approval", '/approvals/apr_1', 'Buyer wants to use GPU hour', 2],
    ['the statement', '/statement', 'No money moved this month.', 1],
    ["an agent's money", '/agents/ag_1', 'Spent this month: $0.40', 1],
  ]

  test.each(screens)('%s says Sandbox or Live as Lens answers, and nothing while it has not', async (_, url, loaded, chips) => {
    for (const state of ['sandbox', 'live'] as const) {
      const calls = mockBff({ requests: [preq], labels: state })
      await renderRouter('./src/app', { initialUrl: url })
      await waitFor(() => expect(screen.getAllByTestId(`money-label-${state}`)).toHaveLength(chips))
      expect(screen.queryByTestId(`money-label-${state === 'live' ? 'sandbox' : 'live'}`)).toBeNull()
      // B57.119: a screen reader reads the word alone (the launch pack's DESIGN.md), the line as its hint.
      expect(screen.getAllByLabelText(state === 'live' ? 'Live' : 'Sandbox')).toHaveLength(chips)
      // One read labels every chip on the screen.
      expect(calls.filter((c) => c.path === '/api/wallets/capabilities')).toHaveLength(1)
    }
    mockBff({ requests: [preq], labels: 'unread' })
    await renderRouter('./src/app', { initialUrl: url })
    expect((await screen.findAllByText(loaded)).length).toBeGreaterThan(0)
    expect(screen.queryByText('Live')).toBeNull()
    expect(screen.queryByText('Sandbox')).toBeNull()
  })

  test('a section is Live only when Lens says live for every capability in it, and a capability with no label draws nothing', async () => {
    expect(labelOf({ spend_on_talyvor: 'live', move_between_own_agents: 'live' }, ['spend_on_talyvor', 'move_between_own_agents'])).toBe('live')
    expect(labelOf({ spend_on_talyvor: 'live', move_between_own_agents: 'sandbox' }, ['spend_on_talyvor', 'move_between_own_agents'])).toBe('sandbox')
    expect(labelOf({ spend_on_talyvor: 'live' }, ['spend_on_talyvor', 'move_between_own_agents'])).toBeNull()
    expect(labelOf({ spend_on_talyvor: 'paused' }, ['spend_on_talyvor'])).toBeNull()
    expect(labelOf(undefined, ['spend_on_talyvor'])).toBeNull()
  })

  test("signed out, the label is Lens's public answer from /api/pricing", async () => {
    mockStore.clear()
    const paths: string[] = []
    globalThis.fetch = jest.fn(async (url: string) => {
      paths.push(url.replace('https://bff.test', ''))
      return new Response(JSON.stringify({ plans: [], labels: { payments_out: 'sandbox' } }), { status: 200 })
    }) as unknown as typeof fetch
    const view = await render(
      <SessionProvider>
        <MoneyLabel capability="payments_out" />
      </SessionProvider>,
    )
    expect(await view.findByTestId('money-label-sandbox')).toBeTruthy()
    expect(paths).toEqual(['/api/pricing'])
  })
})

describe('B57.119 the label in Pocket', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })

  test('a read that failed says Status unknown where the label sits, never nothing (S-06)', async () => {
    mockBff({ labels: 'fail' })
    await renderRouter('./src/app', { initialUrl: '/statement' })
    expect(await screen.findByText('Status unknown')).toBeTruthy()
    expect(screen.getByLabelText('Status unknown').props.accessibilityHint).toBe('Talyvor could not read whether this workspace moves real money.')
    expect(screen.queryByText('Sandbox')).toBeNull()
    expect(screen.queryByText('Live')).toBeNull()
  })

  test.each([
    ['sandbox', 'Sandbox', '#4A5061', '#7A8192', 'Works. No real money moves.'],
    ['live', 'Live', '#0B7A45', '#0B7A45', 'Moves real money.'],
  ] as const)('%s is drawn as pocket.css .status', async (state, word, ink, edge, line) => {
    mockBff({ labels: state })
    const view = await render(
      <SessionProvider>
        <MoneyLabel capability="payments_out" />
      </SessionProvider>,
    )
    const chip = await view.findByTestId(`money-label-${state}`)
    expect(chip.props.accessibilityLabel).toBe(word)
    expect(chip.props.accessibilityHint).toBe(line)
    expect(chip).toHaveStyle({ height: 24, borderRadius: 999, borderWidth: 1.5, borderColor: edge, backgroundColor: '#FFFFFF' })
    expect(view.getByText(word)).toHaveStyle({ color: ink, fontSize: 12 })
    // The mark is pocket.css's own 12-unit drawing: a ringed dot for Live, a dashed square for Sandbox.
    expect(view.getByTestId(`money-label-mark-${state}`)).toBeTruthy()
  })
})

describe('B57.65 the tab bar', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const preq = { id: 'preq_1', status: 'pending_approval', summary: '', client: 'mcp:claude-desktop', totals: { GBP: 4200 }, items: [], created_at: '2026-11-09T08:00:00Z' }
  // The bar draws each tab's icon twice, on and off, and fades between them.
  const badges = () => screen.queryAllByTestId('chats-badge').map((b) => within(b).getByText(/\d/).props.children)

  // B61.54: the tab bar's buttons, in the order the bar draws them.
  const tabs = () => screen.getAllByTestId(/^tab-/).map((b) => b.props.accessibilityLabel)

  test('B68.14: the bar is Chats, Money, Cards and You, in that order, each icon over its word, and pressing each opens it', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/' })
    await screen.findByText('Needs your yes · $0.20')
    expect(tabs()).toEqual(['Chats, 1 waiting', 'Money', 'Cards', 'You'])
    for (const icon of ['chats', 'wallet', 'card', 'user']) expect(screen.getAllByTestId(`icon-${icon}`, { includeHiddenElements: true }).length).toBeGreaterThan(0)
    // Agents, Approvals, Pay and the AI chat are not tabs: Agents and Approvals are in Chats, Pay opens from Money.
    for (const tab of screen.getAllByTestId(/^tab-/))
      for (const icon of ['agents', 'approvals', 'payments', 'chat', 'home']) expect(within(tab).queryAllByTestId(`icon-${icon}`, { includeHiddenElements: true })).toHaveLength(0)
    // Every tab, pressed, is the one you are on: none leads nowhere.
    for (const label of ['Money', 'Cards', 'You', 'Chats, 1 waiting']) {
      await fireEvent.press(screen.getByRole('button', { name: label }))
      await waitFor(() => expect(screen.getByRole('button', { name: label, selected: true })).toBeTruthy())
    }
  })

  test('B68.14: You is Settings as a tab, headed You, with no Back', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/settings' })
    expect(await screen.findByRole('header', { name: 'You' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'You', selected: true })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  })

  test('B68.14: every old tab still lands: Agents on Chats with its filter, Approvals on Chats, Pay as a page with Back to Money', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/agents' })
    expect(await screen.findByRole('tab', { name: 'Agents', selected: true })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Chats, 1 waiting', selected: true })).toBeTruthy()
    expect(await screen.findByRole('link', { name: /^Researcher, AI agent, / })).toBeTruthy()
    // The Agents filter is the agents alone: Talyvor Help is under All.
    expect(screen.queryByText('Talyvor Help')).toBeNull()
    await fireEvent.press(screen.getByRole('tab', { name: 'All' }))
    expect(await screen.findByText('Talyvor Help')).toBeTruthy()

    await renderRouter('./src/app', { initialUrl: '/approvals' })
    expect(await screen.findByRole('tab', { name: 'All', selected: true })).toBeTruthy()
    expect(await screen.findByText('Needs your yes · $0.20')).toBeTruthy()
    expect(screen).toHavePathname('/')

    await renderRouter('./src/app', { initialUrl: '/pay' })
    expect(await screen.findByRole('header', { name: 'Pay' })).toBeTruthy()
    expect(screen.queryByTestId('tab-index')).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByText('1 payment waits for your yes')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Money', selected: true })).toBeTruthy()
  })

  test('the Chats badge counts agents’ requests and prepared payments, and is gone at zero after a push', async () => {
    const start = { approvals: undefined as unknown[] | undefined, requests: [preq] }
    mockBff(start)
    await renderRouter('./src/app', { initialUrl: '/money' })
    expect(await screen.findByText('2 payments wait for your yes')).toBeTruthy()
    await waitFor(() => expect(badges()).toEqual([2, 2]))
    expect(screen.getByLabelText('Chats, 2 waiting')).toBeTruthy()

    // Both are decided elsewhere; the next push refreshes the badge, and at zero it is not drawn.
    start.approvals = []
    start.requests = []
    const { __receive } = Notifications as unknown as { __receive: (d: Record<string, unknown>) => void }
    __receive({ type: 'agent_approval', approval_id: 'apr_9' })
    await waitFor(() => expect(badges()).toEqual([]))
    expect(screen.getByLabelText('Chats')).toBeTruthy()
  })
})

describe('B61.76 the floating tab bar', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    forgetReduceMotion()
  })
  afterEach(() => {
    jest.restoreAllMocks()
    forgetReduceMotion()
  })

  test('the bar floats 12 from the sides and 22 above the inset, 66 high and round, and every tab is at least 48 high', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/money' })
    await screen.findByText('1 payment waits for your yes')
    const bar = StyleSheet.flatten(screen.getByTestId('tabbar-marker-track').parent!.parent!.props.style)
    expect(bar).toMatchObject({ position: 'absolute', start: 12, end: 12, bottom: 22, height: 66, borderRadius: 33 })
    const tabs = screen.getAllByTestId(/^tab-/)
    expect(tabs).toHaveLength(4)
    for (const tab of tabs) {
      const { height, minHeight } = StyleSheet.flatten(tab.props.style)
      expect(Math.max(Number(height ?? 0), Number(minHeight ?? 0))).toBeGreaterThanOrEqual(48)
    }
  })

  test('the marker moves to the tab you press', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true)
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/' })
    await screen.findByText('Needs your yes · $0.20')
    fireEvent(screen.getByTestId('tabbar-marker-track'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 364, height: 66 } } })
    const at = () => StyleSheet.flatten(screen.getByTestId('tabbar-marker').props.style).transform?.[0]
    await waitFor(() => expect(at()).toEqual({ translateX: 0 }))
    await fireEvent.press(screen.getByRole('button', { name: 'Cards' }))
    await waitFor(() => expect(at()).toEqual({ translateX: 182 }))
  })

  test('pressing the tab you are on scrolls it to the top, and its content clears the bar', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo')
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/money' })
    // Home's content ends 32 past the bar's top: 22 above the inset, 66 of bar, then 32.
    let node = (await screen.findByText('1 payment waits for your yes')).parent
    while (node && node.type !== 'RCTScrollView') node = node.parent
    expect(StyleSheet.flatten(node!.props.contentContainerStyle)).toMatchObject({ paddingBottom: 120 })
    await fireEvent.press(screen.getByRole('button', { name: 'Money' }))
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 0 })))
  })
})

describe('B61.54 the Agents tab', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const accounts = [
    { id: 'acc_gbp', currency: 'GBP', purpose: 'company', status: 'open', name: 'The company · GBP', balance_minor: 100_000, test_minor: 0, live_minor: 100_000 },
    { id: 'acc_ag1_gbp', currency: 'GBP', purpose: 'agent', agent_id: 'ag_1', status: 'open', name: 'Researcher · GBP', balance_minor: 4_250, test_minor: 0, live_minor: 4_250 },
    { id: 'acc_ag2_usdc', currency: 'USDC', purpose: 'agent', agent_id: 'ag_2', status: 'open', name: 'Buyer · USDC', balance_minor: 12_000_000, test_minor: 0, live_minor: 12_000_000 },
  ]

  test('B68.15: the Agents filter lists every agent as a row with its face and the AI agent label, and a row opens its chat (B68.16)', async () => {
    mockBff({ paused: true, accounts })
    await renderRouter('./src/app', { initialUrl: '/agents' })
    const researcher = await screen.findByRole('link', { name: /^Researcher, AI agent, Paused\. It pays nothing/ })
    expect(screen.getByRole('link', { name: /^Buyer, AI agent, Needs your yes/ })).toBeTruthy()
    expect(within(researcher).getByTestId(/^face-.*-asleep$/)).toBeTruthy()
    expect(screen.getAllByTestId('chat-label-agent')).toHaveLength(2)
    expect(screen.queryByText(/LXC/)).toBeNull()
    expect(screen.getByRole('tab', { name: 'Agents', selected: true })).toBeTruthy()

    await fireEvent.press(researcher)
    await waitFor(() => expect(screen).toHavePathname('/chats/ag_1'))
  })

  test('Pause every agent on Money opens the pause-all screen', async () => {
    mockBff({ accounts })
    await renderRouter('./src/app', { initialUrl: '/money' })
    await fireEvent.press(await screen.findByRole('link', { name: 'Pause every agent' }))
    expect(await screen.findByRole('button', { name: /Pause every agent/ })).toBeTruthy()
  })

  test('the old Spending and Statement links still open their screens, Home and Activity open them, and Home opens Agents', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/spending' })
    expect(await screen.findByText('Where your money went')).toBeTruthy()
    await renderRouter('./src/app', { initialUrl: '/statement' })
    expect(await screen.findByRole('header', { name: 'Statement' })).toBeTruthy()

    await renderRouter('./src/app', { initialUrl: '/money' })
    await fireEvent.press(await screen.findByRole('link', { name: 'See all agents' }))
    expect(await screen.findByRole('tab', { name: 'Agents', selected: true })).toBeTruthy()
    await renderRouter('./src/app', { initialUrl: '/money' })
    await fireEvent.press(await screen.findByRole('link', { name: 'Spending' }))
    expect(await screen.findByText('Where your money went')).toBeTruthy()
    await renderRouter('./src/app', { initialUrl: '/activity' })
    await fireEvent.press(await screen.findByRole('link', { name: 'Statement' }))
    expect(await screen.findByRole('header', { name: 'Statement' })).toBeTruthy()
  })
})

describe('B68.15 the chat list', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const today = new Date()
  const at = (daysAgo: number, h = 9, m = 17) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo, h, m).toISOString()
  const fiveDaysAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 5)
  const agent = (id: string, name: string, rest: object) => ({ kind: 'agent', id, name, state: 'active', waiting: 0, unread: 0, ...rest })
  // Lens's answer (B68.5), in its order: a request waiting first, then the newest, Talyvor Help last.
  const CHATS = [
    agent('ag_2', 'Buyer', { line: 'request', preview: 'Needs your yes · €412.00', at: at(0), waiting: 1 }),
    agent('ag_1', 'Researcher', { line: 'message', author: 'agent', preview: 'I found three flats', at: at(0, 8, 41), unread: 2 }),
    { kind: 'room', id: 'rm_1', name: 'Lisbon trip', line: 'room', preview: '2 of 5 tasks taken · €1,240.00 held', at: at(1), waiting: 0, unread: 0 },
    agent('ag_3', 'Pixel', { line: 'receipt', preview: 'Paid £86.00 to Harbour Print Co', at: at(5) }),
    { kind: 'help', id: 'help', name: 'Talyvor Help', line: 'help', preview: 'Ask how anything in Talyvor works', at: null, waiting: 0, unread: 0 },
  ]
  const HELP = CHATS.slice(-1)
  /** mockBff, with Lens's chat list answering `chats`. */
  const withChats = (chats: unknown[]) => {
    const inner = globalThis.fetch
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) =>
      url.replace('https://bff.test', '') === '/api/chats' ? new Response(JSON.stringify({ chats }), { status: 200 }) : inner(url, init),
    ) as unknown as typeof fetch
  }
  const names = () => within(screen.getByTestId('chat-list')).getAllByText(/^(Buyer|Researcher|Lisbon trip|Pixel|Talyvor Help)$/).map((t) => t.props.children)
  const open = async (chats: unknown[] = CHATS) => {
    mockBff()
    withChats(chats)
    await renderRouter('./src/app', { initialUrl: '/' })
    await screen.findByTestId('chat-list')
  }

  test('rows keep Lens’s order with Help last; tangerine counts only a yes, unread is ink; every agent says AI agent; the time is the clock, Yesterday, then the date', async () => {
    await open()
    expect(names()).toEqual(['Buyer', 'Researcher', 'Lisbon trip', 'Pixel', 'Talyvor Help'])
    expect(screen.getByText('Needs your yes · €412.00')).toBeTruthy()
    expect(screen.getByText('2 of 5 tasks taken · €1,240.00 held')).toBeTruthy()
    expect(screen.getAllByTestId('chat-count-waiting').map((b) => within(b).getByText(/\d/).props.children)).toEqual([1])
    expect(screen.getAllByTestId('chat-count-unread').map((b) => within(b).getByText(/\d/).props.children)).toEqual([2])
    expect(screen.getAllByTestId('chat-label-agent')).toHaveLength(3)
    expect(screen.getAllByTestId('chat-label-room')).toHaveLength(1)
    expect(screen.getAllByTestId('chat-label-help')).toHaveLength(1)
    expect(screen.getByText('09:17')).toBeTruthy()
    expect(screen.getByText('08:41')).toBeTruthy()
    expect(screen.getByText('Yesterday')).toBeTruthy()
    expect(screen.getByText(`${fiveDaysAgo.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][fiveDaysAgo.getMonth()]}`)).toBeTruthy()
    // The tab's count is the requests waiting.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Chats, 1 waiting' })).toBeTruthy())
  })

  test('Agents and Rooms each show their own kind, and say so when there is none', async () => {
    await open()
    await fireEvent.press(screen.getByRole('tab', { name: 'Agents' }))
    expect(names()).toEqual(['Buyer', 'Researcher', 'Pixel'])
    await fireEvent.press(screen.getByRole('tab', { name: 'Rooms' }))
    expect(names()).toEqual(['Lisbon trip'])

    await open(HELP)
    await fireEvent.press(screen.getByRole('tab', { name: 'Agents' }))
    expect(screen.getByText('No agents yet. Press the plus to make one.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('tab', { name: 'Rooms' }))
    expect(screen.getByText('Nothing here yet.')).toBeTruthy()
  })

  test('Search filters by name as you type, says when nothing matches, and pressed again clears', async () => {
    await open()
    await fireEvent.press(screen.getByRole('button', { name: 'Search chats' }))
    await fireEvent.changeText(screen.getByPlaceholderText('Search chats'), 'pix')
    expect(names()).toEqual(['Pixel'])
    await fireEvent.changeText(screen.getByPlaceholderText('Search chats'), 'nobody')
    expect(screen.getByText('No chat with that name.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Search chats' }))
    expect(screen.queryByPlaceholderText('Search chats')).toBeNull()
    expect(names()).toEqual(['Buyer', 'Researcher', 'Lisbon trip', 'Pixel', 'Talyvor Help'])
  })

  test('an agent’s row opens its chat (B68.16), a Room’s opens the Room (B68.19), Help opens Help, the total opens Money and Pay opens Pay', async () => {
    await open()
    await fireEvent.press(screen.getByRole('link', { name: 'Lisbon trip, Room, 2 of 5 tasks taken · €1,240.00 held, Yesterday' }))
    await waitFor(() => expect(screen).toHavePathname('/rooms/rm_1'))

    await open()
    await fireEvent.press(screen.getByRole('link', { name: /^Researcher, AI agent, I found three flats/ }))
    await waitFor(() => expect(screen).toHavePathname('/chats/ag_1'))

    await open()
    await fireEvent.press(screen.getByRole('link', { name: /^Talyvor Help, AI, / }))
    await waitFor(() => expect(screen).toHavePathname('/help'))

    await open()
    await fireEvent.press(await screen.findByRole('link', { name: /total, open Money$/ }))
    await waitFor(() => expect(screen).toHavePathname('/money'))

    await open()
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay' }))
    expect(await screen.findByRole('header', { name: 'Pay' })).toBeTruthy()
  })

  test('New opens its sheet, and New agent opens the new agent', async () => {
    await open()
    await fireEvent.press(screen.getByRole('button', { name: 'New' }))
    expect(await screen.findByText('Its own account, card and limits')).toBeTruthy()
    await fireEvent.press(screen.getByRole('link', { name: 'New agent' }))
    expect(await screen.findByText('Which agent?')).toBeTruthy()
  })
})

describe('B59.3 a hidden area is not there', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const chatTab = () => [...screen.queryAllByTestId('icon-chat', { includeHiddenElements: true }), ...screen.queryAllByText('Chat', { includeHiddenElements: true })]

  test('a default workspace has no Chat tab, and a link to Chat opens Chats', async () => {
    mockBff({ areas: [] })
    await renderRouter('./src/app', { initialUrl: '/money' })
    await screen.findByText('1 payment waits for your yes')
    expect(chatTab()).toHaveLength(0)

    await renderRouter('./src/app', { initialUrl: '/chat' })
    expect(await screen.findByText('Needs your yes · $0.20')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Chats, 1 waiting', selected: true })).toBeTruthy()
    expect(chatTab()).toHaveLength(0)
  })

  test('a workspace whose areas cannot be read has no Chat tab either', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/money' })
    await screen.findByText('1 payment waits for your yes')
    expect(chatTab()).toHaveLength(0)
  })

})

describe('B61.77 a decision that is its own screen opens as a sheet', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const preq = { id: 'preq_1', status: 'pending_approval', summary: '', client: 'chat', totals: { GBP: 18_000 }, items: [{ position: 1, payee_id: 'py_2', payee_name: 'Kite Accounting', currency: 'GBP', amount_minor: 18_000, reference: 'Invoice 1042', decision: 'needs_approval', reason: 'no permission you signed covers it' }], created_at: new Date().toISOString() }

  test('an approval opens over Chats, and Close returns to Chats', async () => {
    mockBff({ requests: [preq] })
    await renderRouter('./src/app', { initialUrl: '/' })
    await act(() => router.push('/approve/preq_1'))
    expect(await screen.findByText('Pay Kite Accounting £180.00')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen).toHavePathname('/'))
    expect(screen.queryByText('Pay Kite Accounting £180.00')).toBeNull()
  })

  test('Pause every agent opens over Money, and Close returns to Money', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/money' })
    await fireEvent.press(await screen.findByRole('link', { name: 'Pause every agent' }))
    expect(await screen.findByText('Pause every agent?')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen).toHavePathname('/money'))
    expect(screen.queryByText('Pause every agent?')).toBeNull()
  })

  test("an agent's rules open as a sheet over its screen, and Close returns to it", async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/agents/ag_1' })
    await fireEvent.press(await screen.findByRole('button', { name: 'Researcher’s rules' }))
    const sheet = within(await screen.findByTestId('agent-rules'))
    await fireEvent.press(sheet.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByTestId('agent-rules')).toBeNull())
    expect(screen.getByTestId('agent-head')).toBeTruthy()
  })
})

describe('B57.71 Pause every agent, and starting again with Face ID', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    mockPhone.face = true
    mockPhone.reasons = []
  })
  const allCalls = (calls: ReturnType<typeof mockBff>) => calls.filter((c) => c.method === 'POST' && /^\/api\/agents\/(pause|resume)-all/.test(c.path))
  const signOn = () => {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
  }

  test('pausing is instant: one press pauses every agent with no Face ID, and the screen says how to start them again', async () => {
    signOn()
    const calls = mockBff()
    await renderRouter('./src/app', { initialUrl: '/pause-all' })
    expect(await screen.findByText('Pause every agent?')).toBeTruthy()
    expect(screen.getByText('Each agent’s next request or payment is refused until you start them again. Starting them again needs Face ID.')).toBeTruthy()

    await fireEvent.press(screen.getByRole('button', { name: 'Pause every agent' }))
    expect(await screen.findByText('Every agent is paused')).toBeTruthy()
    expect(screen.getByText('Nothing they ask for is paid until you start them again.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Start them with Face ID' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Home' })).toBeTruthy()
    expect(allCalls(calls).map((c) => c.path)).toEqual(['/api/agents/pause-all'])
    expect(mockPhone.reasons).toEqual([])
  })

  test("starting again from Home is a sheet first, then signed with this phone's key over the resume-all challenge", async () => {
    signOn()
    const calls = mockBff({ allPaused: true })
    await renderRouter('./src/app', { initialUrl: '/money' })
    expect(await screen.findByText('Every agent is paused.')).toBeTruthy()

    await fireEvent.press(await screen.findByRole('button', { name: 'Start them with Face ID' }))
    expect(await screen.findByText('Start every agent again?')).toBeTruthy()
    expect(screen.getByText('An agent you paused on its own stays paused.')).toBeTruthy()
    expect(allCalls(calls)).toEqual([])
    const buttons = screen.getAllByRole('button', { name: 'Start them with Face ID' })
    await fireEvent.press(buttons[buttons.length - 1])

    await waitFor(() => expect(screen.queryByText('Every agent is paused.')).toBeNull())
    expect(allCalls(calls).map((c) => c.path)).toEqual(['/api/agents/resume-all/challenge', '/api/agents/resume-all'])
    expect(JSON.parse(allCalls(calls)[1].body!)).toEqual({ assertion: { device_id: 'dev_1', challenge: 'ch_resume_all', signature: 'signed:talyvor-device-v1:ch_resume_all' } })
    expect(mockPhone.reasons).toEqual(['Start every agent'])
  })

  test('a cancelled Face ID starts nothing and says so', async () => {
    signOn()
    mockPhone.face = false
    const calls = mockBff({ allPaused: true })
    await renderRouter('./src/app', { initialUrl: '/pause-all' })
    await fireEvent.press(await screen.findByRole('button', { name: 'Start them with Face ID' }))
    const buttons = await screen.findAllByRole('button', { name: 'Start them with Face ID' })
    await fireEvent.press(buttons[buttons.length - 1])

    expect(await screen.findByText('Nothing changed. You can try again.')).toBeTruthy()
    expect(allCalls(calls).map((c) => c.path)).toEqual(['/api/agents/resume-all/challenge'])
  })

  test("with this phone's key off, the sheet sends nothing and says where to start them", async () => {
    const calls = mockBff({ allPaused: true })
    await renderRouter('./src/app', { initialUrl: '/pause-all' })
    await fireEvent.press(await screen.findByRole('button', { name: 'Start them again' }))
    expect(await screen.findByText('Start your agents again on the web with your passkey, or turn on Approve with Face ID on this phone.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Approvals on this phone' })).toBeTruthy()
    expect(allCalls(calls)).toEqual([])
  })
})

// B68.72 — Talyvor Chat screen 23: Pause every agent's second door, on the chat list's top row, and the strip while
// every agent is paused. The sheets are B57.71's, unchanged; Money keeps its own door (B61.54's test above).
describe('B68.72 Pause every agent from the chat list', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
    mockPhone.face = true
    mockPhone.reasons = []
  })
  const FILTERS = ['All', 'Agents', 'Rooms']
  const allCalls = (calls: ReturnType<typeof mockBff>) => calls.filter((c) => c.method === 'POST' && /^\/api\/agents\/(pause|resume)-all/.test(c.path))
  const signOn = () => {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
  }
  const open = async () => {
    await renderRouter('./src/app', { initialUrl: '/' })
    await screen.findByTestId('chat-list')
  }

  test('on every filter the top row has Pause every agent, which opens the pause sheet; Not now comes back, and pausing shows the strip and the play button', async () => {
    signOn()
    const calls = mockBff()
    await open()
    for (const f of FILTERS) {
      await fireEvent.press(screen.getByRole('tab', { name: f }))
      expect(screen.getByRole('button', { name: 'Pause every agent' })).toBeTruthy()
      expect(screen.queryByTestId('every-agent-paused')).toBeNull()
    }
    await fireEvent.press(screen.getByRole('tab', { name: 'All' }))
    await fireEvent.press(screen.getByRole('button', { name: 'Pause every agent' }))
    expect(await screen.findByText('Pause every agent?')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Not now' }))
    await waitFor(() => expect(screen).toHavePathname('/'))
    expect(allCalls(calls)).toEqual([])

    await fireEvent.press(screen.getByRole('button', { name: 'Pause every agent' }))
    await fireEvent.press(await screen.findByRole('button', { name: 'Pause every agent' }))
    expect(await screen.findByText('Every agent is paused')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Home' }))
    await waitFor(() => expect(screen).toHavePathname('/'))
    const strip = await screen.findByTestId('every-agent-paused')
    expect(within(strip).getByText('Every agent is paused')).toBeTruthy()
    expect(within(strip).getByText('Nothing they ask for is paid until you start them again.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Pause every agent' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Start every agent again' })).toBeTruthy()
    expect(allCalls(calls).map((c) => c.path)).toEqual(['/api/agents/pause-all'])
  })

  test('while every agent is paused, each filter has the strip and the play button, which opens the start-again sheet as built', async () => {
    signOn()
    const calls = mockBff({ allPaused: true })
    await open()
    for (const f of FILTERS) {
      await fireEvent.press(screen.getByRole('tab', { name: f }))
      expect(await screen.findByTestId('every-agent-paused')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Start every agent again' })).toBeTruthy()
    }
    // The strip is not something waiting: the tab still counts only the request.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Chats, 1 waiting' })).toBeTruthy())

    await fireEvent.press(screen.getByRole('button', { name: 'Start every agent again' }))
    expect(await screen.findByText('Start every agent again?')).toBeTruthy()
    expect(screen.getByText('An agent you paused on its own stays paused.')).toBeTruthy()
    const buttons = screen.getAllByRole('button', { name: 'Start them with Face ID' })
    await fireEvent.press(buttons[buttons.length - 1])
    await waitFor(() => expect(screen.queryByTestId('every-agent-paused')).toBeNull())
    expect(screen.getByRole('button', { name: 'Pause every agent' })).toBeTruthy()
    expect(allCalls(calls).map((c) => c.path)).toEqual(['/api/agents/resume-all/challenge', '/api/agents/resume-all'])
    expect(mockPhone.reasons).toEqual(['Start every agent'])
  })

  test("the strip's Start them with Face ID starts every agent straight away, signed over the resume-all challenge", async () => {
    signOn()
    const calls = mockBff({ allPaused: true })
    await open()
    const strip = await screen.findByTestId('every-agent-paused')
    await fireEvent.press(await within(strip).findByRole('button', { name: 'Start them with Face ID' }))
    await waitFor(() => expect(screen.queryByTestId('every-agent-paused')).toBeNull())
    expect(screen.queryByText('Start every agent again?')).toBeNull()
    expect(allCalls(calls).map((c) => c.path)).toEqual(['/api/agents/resume-all/challenge', '/api/agents/resume-all'])
    expect(JSON.parse(allCalls(calls)[1].body!)).toEqual({ assertion: { device_id: 'dev_1', challenge: 'ch_resume_all', signature: 'signed:talyvor-device-v1:ch_resume_all' } })
    expect(mockPhone.reasons).toEqual(['Start every agent'])
    expect(screen.getByRole('button', { name: 'Pause every agent' })).toBeTruthy()
  })

  test('a cancelled Face ID on the strip starts nothing and says so; with the key off, the strip opens the sheet', async () => {
    signOn()
    mockPhone.face = false
    const calls = mockBff({ allPaused: true })
    await open()
    let strip = await screen.findByTestId('every-agent-paused')
    await fireEvent.press(await within(strip).findByRole('button', { name: 'Start them with Face ID' }))
    expect(await within(strip).findByText('Nothing changed. You can try again.')).toBeTruthy()
    expect(allCalls(calls).map((c) => c.path)).toEqual(['/api/agents/resume-all/challenge'])

    mockStore.delete('talyvor.device-key')
    const off = mockBff({ allPaused: true })
    await open()
    strip = await screen.findByTestId('every-agent-paused')
    await fireEvent.press(await within(strip).findByRole('button', { name: 'Start them again' }))
    expect(await screen.findByText('Start your agents again on the web with your passkey, or turn on Approve with Face ID on this phone.')).toBeTruthy()
    expect(allCalls(off)).toEqual([])
  })

  test('an account with no agents has no Pause every agent and no strip', async () => {
    mockBff({ allPaused: true })
    const inner = globalThis.fetch
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace('https://bff.test', '')
      if (path === '/api/agents') return new Response(JSON.stringify({ agents: [], all_paused_at: '2026-10-17T08:30:00Z' }), { status: 200 })
      if (path === '/api/chats') return new Response(JSON.stringify({ chats: [{ kind: 'help', id: 'help', name: 'Talyvor Help', line: 'help', preview: 'Ask how anything in Talyvor works', at: null, waiting: 0, unread: 0 }] }), { status: 200 })
      return inner(url, init)
    }) as unknown as typeof fetch
    await open()
    for (const f of FILTERS) {
      await fireEvent.press(screen.getByRole('tab', { name: f }))
      expect(screen.queryByRole('button', { name: 'Pause every agent' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Start every agent again' })).toBeNull()
      expect(screen.queryByTestId('every-agent-paused')).toBeNull()
    }
    expect(screen.getByRole('button', { name: 'Search chats' })).toBeTruthy()
  })
})

// B61.15 — Nick, 15 Nov: no LXC at all for now; every figure is in the account's own currency. Each screen a launch
// workspace opens, with populated data and the peg read, says LXC, µLXC or ulxc nowhere: not in its text, nor in what a
// screen reader or a field's placeholder says.
describe('B61.15 no LXC on any screen', () => {
  beforeEach(() => {
    mockStore.clear()
    mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  })
  const approval = {
    id: 'apr_1', agent_id: 'ag_2', amount_ulxc: 2_000_000, model: '', payee: { kind: 'listing', id: 'l_1', name: 'GPU hour' }, status: 'pending', created_at: '2026-10-17T08:00:00Z',
    expires_at: '2099-01-01T08:00:00Z', asks_above_ulxc: 1_000_000, budget_left_after_ulxc: 8_000_000,
    paid_from: { kind: 'lxc', account_id: 'agent:ag_2', name: 'Buyer’s balance', currency: '', amount_minor: 2_000_000, balance_minor: 3_000_000 },
  }
  const said = (node: unknown, out: string[] = []): string[] => {
    if (typeof node === 'string') out.push(node)
    else if (Array.isArray(node)) node.forEach((n) => said(n, out))
    else if (node && typeof node === 'object') {
      const n = node as { props?: Record<string, unknown>; children?: unknown }
      for (const p of ['accessibilityLabel', 'accessibilityHint', 'placeholder', 'aria-label']) if (typeof n.props?.[p] === 'string') out.push(n.props[p] as string)
      said(n.children, out)
    }
    return out
  }
  test.each([
    ['Home', '/money', 'Your team’s agents'],
    ["an agent's page", '/agents/ag_1', 'Spent this month: $0.40'],
    ['Chats', '/', 'Needs your yes · $0.20'],
    ["an agent's approval", '/approvals/apr_1', 'Budget left after'],
    ['the statement', '/statement', 'Spent on a request'],
    ['Activity', '/activity', 'Activity'],
  ])('%s', async (_, url, loaded) => {
    const lines = [{ posting_id: 1, entry_id: 'e_1', at: '2026-11-02T10:00:00Z', account: 'agent:ag_1', kind: 'spend', amount_ulxc: -1_500_000, counterparty: '', balance_after_ulxc: 11_000_000 }]
    mockBff({ usdPerLXC: 0.1, approvals: [approval], agentApprovals: [{ ...approval, agent_id: 'ag_1' }], lines })
    await renderRouter('./src/app', { initialUrl: url })
    expect((await screen.findAllByText(loaded)).length).toBeGreaterThan(0)
    await waitFor(() => expect(said(screen.toJSON()).join('\n')).toMatch(/\$\d/))
    expect(said(screen.toJSON()).filter((s) => /lxc/i.test(s))).toEqual([])
  })
})
