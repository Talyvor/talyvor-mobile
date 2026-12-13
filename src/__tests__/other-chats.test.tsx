import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

// B68.74 — You on the phone: "Talyvor in other chats", as the web's Settings draws it (suite B68.66). Claude through the
// connector, then Slack, Teams and Discord, each with what it gets and what it never gets, saved and removed through the
// BFF's /api/approval-chat; and the plan line when the plan has no Slack, Teams and Discord approvals.

jest.setTimeout(30_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))

type Hook = { kind: string; host: string; approvals: boolean; receipts: boolean; updated_at: string }

/** The BFF, with Lens's record of the workspace's one webhook; it answers the kind and the host, never the address. */
function mockBff({ on = true, hook = null as Hook | null, assistants = [] as { id: string; name: string }[] } = {}) {
  const state = { hook }
  const calls: { method: string; body?: unknown }[] = []
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    const route = `${method} ${url.replace('https://bff.test', '')}`
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    switch (route) {
      case 'POST /auth/lock':
        return new Response(null, { status: 204 })
      case 'POST /auth/unlock':
        return JSON.parse(init.body as string).passcode === '418263' ? new Response(null, { status: 204 }) : json({ error: 'That passcode is not right.' }, 400)
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_maya' })
      case 'GET /api/workspace/name':
        return json({ id: 'ws_maya', name: 'Maya Lind' })
      case 'GET /api/money/notices':
        return json({ settings: { timezone: 'Europe/London', quiet_from: '', quiet_until: '', off: [] }, notices: [] })
      case 'GET /api/connect/assistants':
        return json({ assistants })
      case 'GET /api/approval-chat':
        return json({ capability: 'approval_chat', enabled: true, data: { on, hook: state.hook } })
      case 'PUT /api/approval-chat': {
        const body = JSON.parse(init.body as string) as { kind: string; url: string; approvals: boolean; receipts: boolean }
        calls.push({ method, body })
        if (!body.url.startsWith('https://hooks.slack.com/')) return json({ error: 'approvalchat: that is not a Slack incoming webhook' }, 400)
        state.hook = { kind: body.kind, host: 'hooks.slack.com', approvals: body.approvals, receipts: body.receipts, updated_at: '2026-12-13T01:00:00Z' }
        return json(state.hook)
      }
      case 'DELETE /api/approval-chat':
        calls.push({ method })
        state.hook = null
        return new Response(null, { status: 204 })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
  return { state, calls }
}

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z', person: true }))
})

async function openYou() {
  await renderRouter('./src/app', { initialUrl: '/settings' })
  await screen.findByTestId('lock-screen')
  for (const d of '418263') await fireEvent.press(screen.getByRole('button', { name: d }))
  await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull())
}

const NEVER = 'Never gets a decision, a balance, an account number or a card.'

test('the card lists Claude, then Slack, Teams and Discord, each with what it gets and what it never gets', async () => {
  mockBff({ hook: { kind: 'teams', host: 'example.webhook.office.com', approvals: true, receipts: true, updated_at: '2026-12-12T09:00:00Z' }, assistants: [{ id: 'g1', name: 'Claude' }] })
  await openYou()
  const card = within(await screen.findByTestId('other-chats'))
  expect(card.getByText('Talyvor in other chats')).toBeTruthy()
  expect(await card.findByText('Through our connector')).toBeTruthy()
  expect(card.getByRole('button', { name: 'Manage' })).toBeTruthy()
  const slack = within(await screen.findByTestId('other-chats-slack'))
  expect(slack.getByText('Not connected · can get approvals, receipts or both')).toBeTruthy()
  expect(slack.getByText(NEVER)).toBeTruthy()
  expect(slack.getByRole('button', { name: 'Connect Slack' })).toBeTruthy()
  const teams = within(screen.getByTestId('other-chats-teams'))
  expect(teams.getByText('example.webhook.office.com · gets approvals and receipts')).toBeTruthy()
  expect(teams.getByText(NEVER)).toBeTruthy()
  const discord = within(screen.getByTestId('other-chats-discord'))
  expect(discord.getByText(NEVER)).toBeTruthy()
  expect(card.queryByTestId('other-chats-plan')).toBeNull()
})

// B57.261 — drawn in Pocket as the web's B57.258 draws it: each row starts with its letter tile, a connected row wears the
// Connected chip at its end (so its line is just the host and what it gets), and the never-gets line sits past the tile.
test('in Pocket, each row starts with its letter tile and a connected one wears the Connected chip', async () => {
  mockBff({ hook: { kind: 'teams', host: 'example.webhook.office.com', approvals: true, receipts: true, updated_at: '2026-12-12T09:00:00Z' }, assistants: [{ id: 'g1', name: 'Claude' }] })
  await openYou()
  const claude = within(await screen.findByTestId('other-chats-claude'))
  expect(await claude.findByText('Connected')).toBeTruthy()
  expect(claude.getByText('Through our connector')).toBeTruthy()
  for (const [kind, letter] of [['claude', 'C'], ['slack', 'S'], ['teams', 'T'], ['discord', 'D']]) {
    expect(within(await screen.findByTestId(`other-chats-tile-${kind}`)).getByText(letter)).toBeTruthy()
  }
  const teams = within(screen.getByTestId('other-chats-teams'))
  expect(teams.getByText('Connected')).toBeTruthy()
  expect(teams.getByText('example.webhook.office.com · gets approvals and receipts')).toBeTruthy()
  const slack = within(screen.getByTestId('other-chats-slack'))
  expect(slack.queryByText('Connected')).toBeNull()
  expect(slack.getByTestId('other-chats-slack-never').props.style).toEqual(expect.objectContaining({ paddingLeft: 48 }))
})

test('saving a Slack webhook calls /api/approval-chat, replaces the one saved, and draws only the host Lens answered', async () => {
  const bff = mockBff({ hook: { kind: 'teams', host: 'example.webhook.office.com', approvals: true, receipts: false, updated_at: '2026-12-12T09:00:00Z' } })
  await openYou()
  expect(await screen.findByText('Through our connector · Not connected')).toBeTruthy()
  const slack = within(await screen.findByTestId('other-chats-slack'))
  await fireEvent.press(slack.getByRole('button', { name: 'Connect Slack' }))
  expect(slack.getByText('This replaces your Teams webhook.')).toBeTruthy()
  // Lens's refusal is said in its words, and nothing is saved
  await fireEvent.changeText(slack.getByLabelText('Slack incoming webhook address'), 'https://example.com/x')
  await fireEvent.press(slack.getByRole('button', { name: 'Save webhook' }))
  expect(await slack.findByText('That is not a Slack incoming webhook.')).toBeTruthy()
  await fireEvent.changeText(slack.getByLabelText('Slack incoming webhook address'), ' https://hooks.slack.com/services/T0/B0/x ')
  await fireEvent.press(slack.getByRole('switch', { name: 'Receipts' }))
  await fireEvent.press(slack.getByRole('button', { name: 'Save webhook' }))
  expect(await slack.findByText('hooks.slack.com · gets approvals and receipts')).toBeTruthy()
  expect(bff.calls.at(-1)).toEqual({ method: 'PUT', body: { kind: 'slack', url: 'https://hooks.slack.com/services/T0/B0/x', approvals: true, receipts: true } })
  expect(bff.state.hook?.kind).toBe('slack')
  expect(screen.queryByText(/services\/T0/)).toBeNull()
  expect(within(screen.getByTestId('other-chats-teams')).getByText('Not connected · can get approvals, receipts or both')).toBeTruthy()
})

test('removing the webhook asks first, then calls DELETE /api/approval-chat', async () => {
  const bff = mockBff({ hook: { kind: 'discord', host: 'discord.com', approvals: false, receipts: true, updated_at: '2026-12-12T09:00:00Z' } })
  await openYou()
  const discord = within(await screen.findByTestId('other-chats-discord'))
  expect(await discord.findByText('discord.com · gets receipts')).toBeTruthy()
  await fireEvent.press(discord.getByRole('button', { name: 'Remove' }))
  expect(discord.getByText('Nothing more then goes to Discord.')).toBeTruthy()
  expect(bff.calls).toEqual([])
  await fireEvent.press(discord.getByRole('button', { name: 'Remove Discord webhook' }))
  expect(await discord.findByText('Not connected · can get approvals, receipts or both')).toBeTruthy()
  expect(bff.calls).toEqual([{ method: 'DELETE' }])
})

test('a plan without Slack, Teams and Discord approvals says so, and offers no way to connect one', async () => {
  mockBff({ on: false })
  await openYou()
  const plan = within(await screen.findByTestId('other-chats-plan'))
  expect(plan.getByText('Slack, Teams and Discord approvals aren’t part of your plan.')).toBeTruthy()
  expect(plan.getByRole('button', { name: 'See plans' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Connect Slack' })).toBeNull()
  expect(within(screen.getByTestId('other-chats-slack')).getByText(NEVER)).toBeTruthy()
})
