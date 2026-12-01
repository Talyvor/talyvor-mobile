import { renderRouter, screen, within } from 'expo-router/testing-library'

// B68.19 — a Room on the phone, opened from its row in Chats: read-only, from today's Room reads. Its tasks, the money
// its wallet holds, its payouts and its members; no messages and no message box (Lens B68.12 keeps them off).

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))

const member = (workspace_id: string, workspace_name: string, role: string) => ({ workspace_id, workspace_name, role, joined_at: '2026-11-01T09:00:00Z' })
const ROOM = {
  id: 'rm_1',
  title: 'Lisbon trip',
  description: 'Flights, a flat and the concert.',
  visibility: 'private',
  member_count: 3,
  members: [member('ws_1', 'Lind household', 'owner'), member('ws_2', 'Harbour Trips', 'editor'), member('ws_3', 'Ana Costa', 'viewer')],
  me: member('ws_1', 'Lind household', 'owner'),
}
const task = (id: string, title: string, size: string, points: number, claimant?: [string, string]) => ({
  id,
  title,
  size,
  points,
  created_at: '2026-11-02T09:00:00Z',
  ...(claimant ? { claimant_workspace_id: claimant[0], claimant_workspace_name: claimant[1] } : {}),
})
const TASKS = [task('t1', 'Book the flights', 'M', 300, ['ws_1', 'Lind household']), task('t2', 'Find a flat', 'L', 1200, ['ws_2', 'Harbour Trips']), task('t3', 'Buy the tickets', 'S', 100)]
const payout = (id: string, ws: string, minor: number, status: string, source = 'room:rm_1:k1') => ({ id, source, recipient_workspace_id: ws, amount_minor: minor, currency: 'EUR', status, created_at: '2026-11-20T09:00:00Z' })
const PAYOUTS = [payout('p1', 'ws_1', 12_000, 'held'), payout('p2', 'ws_2', 8_000, 'completed'), payout('p3', 'ws_2', 5_000, 'completed', 'room:rm_9:k1')]

let calls: string[] = []

function mockBff({ room = ROOM as unknown, tasks = TASKS as unknown[] } = {}) {
  calls = []
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    calls.push(call)
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/workspace/account':
        return json({ account_type: 'personal', money_kind: 'fiat' })
      case 'GET /api/workspace/areas':
        return json({ areas: ['rooms'] })
      case 'GET /api/rooms/rm_1':
        return room ? json(room) : json({ error: 'rooms: not found: room' }, 404)
      case 'GET /api/rooms/rm_1/tasks':
        return json(tasks)
      case 'GET /api/money/earnings-payouts':
        return json({ payouts: PAYOUTS })
      case 'GET /api/chats':
        return json({ chats: [{ kind: 'room', id: 'rm_1', name: 'Lisbon trip', line: 'room', preview: '2 of 3 tasks taken · €1,240.00 held', at: null, waiting: 0, unread: 0, held: { minor: 124_000, currency: 'EUR' } }] })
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
  await renderRouter('./src/app', { initialUrl: '/rooms/rm_1' })
  await screen.findByTestId('room-hero')
}

test('the Room shows its name, the Room label, its members count, the money its wallet holds and its tasks taken', async () => {
  mockBff()
  await open()
  const hero = within(screen.getByTestId('room-hero'))
  expect(hero.getByRole('header', { name: 'Lisbon trip' })).toBeTruthy()
  expect(hero.getByText('Room')).toBeTruthy()
  expect(hero.getByText('3 members')).toBeTruthy()
  expect(hero.getByText('Flights, a flat and the concert.')).toBeTruthy()
  const facts = within(screen.getByTestId('room-facts'))
  expect(facts.getByLabelText('Money held: €1,240.00')).toBeTruthy()
  expect(facts.getByLabelText('Tasks: 2 of 3 taken')).toBeTruthy()
})

test('its tasks say who claimed each, its payouts are this Room’s only, and its members are named with their roles', async () => {
  mockBff()
  await open()
  const tasks = within(screen.getByTestId('room-tasks'))
  expect(tasks.getByText('Book the flights')).toBeTruthy()
  expect(tasks.getByText('Size M · 300 points')).toBeTruthy()
  expect(tasks.getByText('Claimed by you')).toBeTruthy()
  expect(tasks.getByText('Claimed by Harbour Trips')).toBeTruthy()
  expect(tasks.getByText('Open · anyone in the room may claim it')).toBeTruthy()

  const payouts = within(screen.getByTestId('room-payouts'))
  expect(payouts.getByLabelText('You: €120.00, held until you save payout details')).toBeTruthy()
  expect(payouts.getByLabelText('Harbour Trips: €80.00, paid')).toBeTruthy()
  // Another Room's payout is not this Room's.
  expect(payouts.queryByLabelText('Harbour Trips: €50.00, paid')).toBeNull()

  const members = within(screen.getByTestId('room-members'))
  expect(members.getByText('You')).toBeTruthy()
  expect(members.getByText('Owner')).toBeTruthy()
  expect(members.getByText('Harbour Trips')).toBeTruthy()
  expect(members.getByText('Editor')).toBeTruthy()
  expect(members.getByText('Ana Costa')).toBeTruthy()
  expect(members.getByText('Viewer')).toBeTruthy()
})

test('there are no messages and no message box, only Lens’s sentence; nothing is read from messages and nothing is sent', async () => {
  mockBff()
  await open()
  expect(screen.getByText('Messages in Rooms come with encrypted groups.')).toBeTruthy()
  expect(screen.queryByPlaceholderText(/message/i)).toBeNull()
  expect(screen.queryByRole('button', { name: /send/i })).toBeNull()
  expect(calls.filter((c) => c.includes('/messages') || c.includes('/events'))).toEqual([])
  expect(calls.filter((c) => !c.startsWith('GET '))).toEqual([])
})

test('a Room with no tasks says so, and a Room this workspace is not in says so', async () => {
  mockBff({ tasks: [] })
  await open()
  expect(screen.getByText('No tasks on the board yet.')).toBeTruthy()
  expect(within(screen.getByTestId('room-facts')).getByLabelText('Tasks: None yet')).toBeTruthy()

  mockBff({ room: null })
  await renderRouter('./src/app', { initialUrl: '/rooms/rm_1' })
  expect(await screen.findByText('You are not in this room.')).toBeTruthy()
})

// B57.255 — the Room in Pocket, drawn as the agent card (Talyvor Chat screen 3) draws its facts and sections.
test('the Room is drawn as the agent card: its 26-high Room label, task and member rows with their marks, payouts as facts', async () => {
  mockBff()
  await open()
  // The Room label is the agent card's own "AI agent" label, 26 high with its icon, not the chat row's small one.
  const label = within(screen.getByTestId('room-hero')).getByTestId('room-label')
  expect(label).toHaveStyle({ height: 26 })
  expect(within(label).getByText('Room')).toBeTruthy()

  // Each task leads with its mark, as the card's rules lead with theirs: taken or open.
  const tasks = within(screen.getByTestId('room-tasks'))
  expect(tasks.getAllByTestId('room-task-taken')).toHaveLength(2)
  expect(tasks.getAllByTestId('room-task-open')).toHaveLength(1)

  // Each payout is a fact: the member on the left, the sum and its state on the right, read out in the web's words.
  const payouts = within(screen.getByTestId('room-payouts'))
  expect(payouts.getByLabelText('You: €120.00, held until you save payout details')).toBeTruthy()
  expect(payouts.getByLabelText('Harbour Trips: €80.00, paid')).toBeTruthy()
  expect(payouts.getByText('€120.00')).toBeTruthy()
  expect(payouts.getByText('Held until you save payout details')).toBeTruthy()
  expect(payouts.getByText('Paid')).toBeTruthy()

  // Each member leads with their two-letter picture, as the Room's own.
  const members = within(screen.getByTestId('room-members'))
  for (const two of ['LH', 'HT', 'AC']) expect(members.getByText(two)).toBeTruthy()
})
