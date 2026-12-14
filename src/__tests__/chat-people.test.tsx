import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import type { Line, PersonChatSummary } from '../person-chat'

// B68.34 — people in the chat list (CHAT-DESIGN.md section 2): each contact's row says the last line of the chat this
// phone decrypted, with its unread count in ink, among Lens's rows in their order; the People filter keeps only them;
// New gains New chat and Scan a code; You gains the chat card, whose Who can read what opens screen 11.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: async () => undefined,
  useAudioRecorder: () => ({}),
  createAudioPlayer: () => ({ play: () => undefined, remove: () => undefined }),
}))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))

const now = Date.now()
const ago = (min: number) => new Date(now - min * 60_000).toISOString()
const at = ago(30)

/** What this phone decrypted: Luca's voice note, unread, and Dana's chat ending in the payment I sent her. */
const mockChats: Record<string, PersonChatSummary> = {
  cp_luca: { last: { key: 's7', at: ago(20), from: 'them', said: { t: 'voice', media: { id: 'm1', token: 't', key: 'A'.repeat(43), bytes: 900 }, ms: 14_000 } } as Line, unread: 1 },
  cp_dana: { last: { key: 's9', at, from: 'me', said: { t: 'paid', entry: 'me_dana', words: '' } } as Line, unread: 0 },
}
let mockCaughtUp: string[][] = []
jest.mock('../person-chat', () => ({
  ...jest.requireActual('../person-chat'),
  personChatSummaries: async () => mockChats,
  catchUpPersonChats: async (_: unknown, ids: string[]) => void mockCaughtUp.push(ids),
}))

let calls: string[] = []

beforeEach(() => {
  calls = []
  mockCaughtUp = []
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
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
      case 'GET /api/workspace/name':
        return json({ id: 'ws_1', name: 'Maya Lind' })
      case 'GET /api/money/notices':
        return json({ settings: [], notices: [] })
      case 'GET /api/chats':
        return json({
          chats: [
            { kind: 'agent', id: 'ag_1', name: 'Juno', colour: 'peach', state: 'active', line: 'request', preview: 'Needs your yes · €412.00', at: ago(90), waiting: 1, unread: 0 },
            { kind: 'agent', id: 'ag_2', name: 'Pixel', colour: 'mint', state: 'active', line: 'receipt', preview: 'Paid £86.00 to Harbour Print Co', at: ago(3 * 24 * 60), waiting: 0, unread: 0 },
            { kind: 'help', id: 'help', name: 'Talyvor Help', line: 'help', preview: 'Ask how anything in Talyvor works', at: null, waiting: 0, unread: 0 },
          ],
        })
      case 'GET /api/chat/contacts':
        return json({
          contacts: [
            { id: 'cp_dana', name: 'Dana Reyes', handle: 'dana', identity_checked: true },
            { id: 'cp_luca', name: 'Luca Moretti', handle: 'luca', identity_checked: true },
          ],
          asked_me: [{ id: 'cp_ana', name: 'Ana Costa', handle: 'ana', identity_checked: true }],
          asked: [],
          blocked: [{ id: 'cp_bo', name: 'Bo Smith', handle: 'bo', identity_checked: false }],
        })
      case 'GET /api/money/accounts':
        return json({ accounts: [{ id: 'acc_usd', currency: 'USD', purpose: 'company', status: 'open', name: '', balance_minor: 200_000, test_minor: 0, live_minor: 200_000 }] })
      case 'GET /api/money/accounts/acc_usd/statement':
        // Lens's record of what I sent Dana: $120.00 out of my account.
        return json({
          account_id: 'acc_usd',
          currency: 'USD',
          from: '',
          to: '',
          lines: [{ entry_id: 'me_dana', line: 1, at, kind: 'person_payment', amount_minor: -12_000, counterparty: 'Dana R.', memo: 'Half of dinner', balance_after_minor: 188_000 }],
        })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
})

const rowNames = () => within(screen.getByTestId('chat-list')).getAllByRole('link').map((r) => r.props.accessibilityLabel.split(', ')[0])

test('people are rows of the chat list: their line from the decrypted chat, unread in ink, in the list’s order', async () => {
  await renderRouter('./src/app', { initialUrl: '/' })
  const luca = await screen.findByRole('link', { name: /^Luca Moretti, Voice note · 0:14/ })
  // The payment line is said from Lens's record of it, never from the message.
  const dana = await screen.findByRole('link', { name: /^Dana Reyes, You sent \$120\.00/ })
  // Waiting first, then newest first with the people among Lens's rows, Help last. Whom I blocked, and an ask not yet
  // answered, have no row.
  expect(rowNames()).toEqual(['Juno', 'Luca Moretti', 'Dana Reyes', 'Pixel', 'Talyvor Help'])
  // A person's row: initials on a tint of ink, no AI label, unread counted in ink.
  expect(within(luca).getByText('LM')).toBeTruthy()
  expect(within(luca).queryByTestId('chat-label-agent')).toBeNull()
  expect(within(luca).getByTestId('chat-count-unread')).toBeTruthy()
  expect(within(luca).getByText('1')).toBeTruthy()
  expect(within(dana).queryByTestId('chat-count-unread')).toBeNull()
  // The phone read what was new in its contacts' chats, never a blocked person's.
  await waitFor(() => expect(mockCaughtUp).toEqual([['cp_dana', 'cp_luca']]))
  // Lens is never asked for a person's preview: nothing but the contacts and my own statement.
  expect(calls.filter((c) => c.includes('/api/chat/') && c !== 'GET /api/chat/contacts')).toEqual([])

  // People keeps only them, in the same order; Agents keeps only the agents.
  await fireEvent.press(screen.getByRole('tab', { name: 'People' }))
  expect(rowNames()).toEqual(['Luca Moretti', 'Dana Reyes'])
  await fireEvent.press(screen.getByRole('tab', { name: 'Agents' }))
  expect(rowNames()).toEqual(['Juno', 'Pixel'])

  // A person's row opens their chat.
  await fireEvent.press(screen.getByRole('tab', { name: 'People' }))
  await fireEvent.press(screen.getByRole('link', { name: /^Dana Reyes/ }))
  await waitFor(() => expect(screen).toHavePathname('/people/cp_dana'))
})

test('New offers New agent, New chat and Scan a code; New chat lists the contacts and opens a chat', async () => {
  await renderRouter('./src/app', { initialUrl: '/' })
  await screen.findByRole('link', { name: /^Dana Reyes/ })
  await fireEvent.press(screen.getByRole('button', { name: 'New' }))
  expect(await screen.findByRole('link', { name: 'New agent' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Scan a code' })).toBeTruthy()
  await fireEvent.press(screen.getByRole('link', { name: 'New chat' }))
  const people = within(await screen.findByTestId('new-chat-people'))
  expect(people.getByText('Your contacts on Talyvor.')).toBeTruthy()
  expect(people.getByRole('link', { name: 'Luca Moretti, Identity checked' })).toBeTruthy()
  await fireEvent.press(people.getByRole('link', { name: 'Dana Reyes, Identity checked' }))
  await waitFor(() => expect(screen).toHavePathname('/people/cp_dana'))
})

test('You has the chat card: My code opens Codes, and Who can read what opens screen 11 in its words', async () => {
  await renderRouter('./src/app', { initialUrl: '/settings' })
  const card = within(await screen.findByTestId('you-chat-card'))
  expect(card.getByText('People scan it to add you or pay you')).toBeTruthy()
  await fireEvent.press(card.getByText('Who can read what'))
  expect(await screen.findByText('Talyvor can’t read your chats with people.')).toBeTruthy()
  expect(screen.getByText('They are encrypted on your phone, always. Money is different: it is never hidden.')).toBeTruthy()
  const cant = within(screen.getByTestId('privacy-cant-read'))
  for (const t of ['A chat between people', 'A voice or video call', 'Photos, files and voice notes', 'Your backup']) expect(cant.getByText(t)).toBeTruthy()
  const can = within(screen.getByTestId('privacy-can-read'))
  for (const t of ['A chat with an agent in it', 'A payment', 'A report you send']) expect(can.getByText(t)).toBeTruthy()
  expect(within(screen.getByTestId('privacy-first-line')).getByText("Juno is an AI agent. Talyvor's agent service and the company that runs its AI read what you write here.")).toBeTruthy()

  await renderRouter('./src/app', { initialUrl: '/settings' })
  await fireEvent.press(within(await screen.findByTestId('you-chat-card')).getByText('My code'))
  await waitFor(() => expect(screen).toHavePathname('/code'))
})

test('B68.59 — You’s chat card has its third row, Link a computer, which opens the scanner', async () => {
  await renderRouter('./src/app', { initialUrl: '/settings' })
  const card = within(await screen.findByTestId('you-chat-card'))
  expect(card.getByText('Scan the code on its screen')).toBeTruthy()
  await fireEvent.press(card.getByText('Link a computer'))
  await waitFor(() => expect(screen).toHavePathname('/code'))
  expect(screen).toHaveSearchParams({ tab: 'scan' })
})

test('B57.276 — in Pocket, You’s Link a computer row wears the reference’s link mark (chatYouRows)', async () => {
  await renderRouter('./src/app', { initialUrl: '/settings' })
  const card = within(await screen.findByTestId('you-chat-card'))
  expect(card.getByTestId('icon-link', { includeHiddenElements: true })).toBeTruthy()
})

// B57.265 — the same screens in Pocket (texts-light.json "ph home", "ph sheet:newChat", "ph sheet:pickPerson", "ph you"
// and "ph privacy"): Scan a code wears the reference's scan mark (corners round a code) on the money strip, New and You;
// New's rows and New chat's people sit in one card, as SH.newChat and SH.pickPerson draw them; Who can read what marks a
// call with a handset, a payment with a note and a report with Help's bubble, as privacyBody does.
test('in Pocket: the scan mark, New and New chat as cards, and screen 11’s marks', async () => {
  await renderRouter('./src/app', { initialUrl: '/' })
  await screen.findByRole('link', { name: /^Dana Reyes/ })
  // The reference's scan mark: four corners round the code's two squares, not a chart.
  const mark = within(screen.getByRole('button', { name: 'Scan a code' })).getByTestId('icon-scan', { includeHiddenElements: true })
  type Shape = { type: string; children?: readonly (Shape | string)[] | null }
  const rects = (n: Shape | string): number => (typeof n === 'string' ? 0 : (n.type === 'RNSVGRect' ? 1 : 0) + (n.children ?? []).reduce((a, c) => a + rects(c), 0))
  expect(rects(mark as unknown as Shape)).toBe(2)
  await fireEvent.press(screen.getByRole('button', { name: 'New' }))
  const card = within(await screen.findByTestId('new-sheet-card'))
  for (const [name, icon] of [
    ['New agent', 'agents'],
    ['New chat', 'chats'],
    ['Scan a code', 'scan'],
  ])
    expect(within(card.getByRole('link', { name })).getByTestId(`icon-${icon}`, { includeHiddenElements: true })).toBeTruthy()
  await fireEvent.press(card.getByRole('link', { name: 'New chat' }))
  const people = within(await screen.findByTestId('new-chat-card'))
  expect(people.getAllByRole('link').map((r) => r.props.accessibilityLabel)).toEqual(['Dana Reyes, Identity checked', 'Luca Moretti, Identity checked'])

  await renderRouter('./src/app', { initialUrl: '/settings' })
  const you = within(await screen.findByTestId('you-chat-card'))
  expect(you.getByTestId('icon-scan', { includeHiddenElements: true })).toBeTruthy()
  await fireEvent.press(you.getByText('Who can read what'))
  const cant = within(await screen.findByTestId('privacy-cant-read'))
  const can = within(screen.getByTestId('privacy-can-read'))
  for (const icon of ['chats', 'call', 'image', 'key']) expect(cant.getByTestId(`icon-${icon}`, { includeHiddenElements: true })).toBeTruthy()
  for (const icon of ['agents', 'money', 'help']) expect(can.getByTestId(`icon-${icon}`, { includeHiddenElements: true })).toBeTruthy()
})
