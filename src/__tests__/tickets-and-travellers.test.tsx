import { render } from '@testing-library/react-native'
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library'

import type { Plan, PlanBooking, PlanItem } from '@talyvor/bff-client'

import { PlanCard } from '../components/thread-services'
import { MONO, ticketRow, ticketsLaidOut } from '../tickets'

// B69.35 — tickets kept on the phone, and traveller details (talyvor-chat CHAT-DESIGN.md section 10, screens 18 and 20),
// as the web's suite B69.33. Tickets and booking codes open from a booked plan's card, are kept sealed on the phone and
// open with no signal; "Add to calendar" opens the phone's own calendar sheet; there is no Wallet button while passes are
// off. Traveller details under You show every field "On file" until this phone's key signs Lens's show challenge (B69.48)
// for that traveller. No booking code, ticket code or traveller field reaches a log, a crash report or analytics: the
// app sends neither of the last two anywhere, so its console is the one place a field could leak, and it is checked here.

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
jest.mock('expo-crypto', () => {
  const nc = jest.requireActual('crypto') as typeof import('crypto')
  class AESEncryptionKey {
    raw: Buffer
    constructor(raw: Buffer) {
      this.raw = raw
    }
    static import = async (b: Uint8Array) => new AESEncryptionKey(Buffer.from(b))
  }
  class AESSealedData {
    all: Buffer
    constructor(all: Buffer) {
      this.all = all
    }
    static fromCombined = (b: Uint8Array) => new AESSealedData(Buffer.from(b))
    combined = async () => new Uint8Array(this.all)
  }
  return {
    randomUUID: () => nc.randomUUID(),
    getRandomBytes: (n: number) => new Uint8Array(nc.randomBytes(n)),
    AESEncryptionKey,
    AESSealedData,
    aesEncryptAsync: async (pt: Uint8Array, key: AESEncryptionKey) => {
      const iv = nc.randomBytes(12)
      const c = nc.createCipheriv('aes-256-gcm', key.raw, iv)
      const ct = Buffer.concat([c.update(pt), c.final()])
      return new AESSealedData(Buffer.concat([iv, ct, c.getAuthTag()]))
    },
    aesDecryptAsync: async (s: AESSealedData, key: AESEncryptionKey) => {
      const d = nc.createDecipheriv('aes-256-gcm', key.raw, s.all.subarray(0, 12))
      d.setAuthTag(s.all.subarray(-16))
      return new Uint8Array(Buffer.concat([d.update(s.all.subarray(12, -16)), d.final()]))
    },
  }
})
/** The phone's files, by uri. */
const mockFiles = new Map<string, Uint8Array>()
jest.mock('expo-file-system', () => {
  class File {
    name: string
    uri: string
    constructor(dir: { uri: string }, name: string) {
      this.name = name
      this.uri = `${dir.uri}/${name}`
    }
    get exists() {
      return mockFiles.has(this.uri)
    }
    create() {
      mockFiles.set(this.uri, new Uint8Array())
    }
    write(b: Uint8Array) {
      mockFiles.set(this.uri, new Uint8Array(b))
    }
    async bytes() {
      return mockFiles.get(this.uri)!
    }
    delete() {
      mockFiles.delete(this.uri)
    }
  }
  class Directory {
    uri: string
    constructor(d: { uri: string }) {
      this.uri = d.uri
    }
    list() {
      return [...mockFiles.keys()].filter((k) => k.startsWith(`${this.uri}/`)).map((k) => new File(this, k.slice(this.uri.length + 1)))
    }
  }
  return { File, Directory, Paths: { document: { uri: 'file:///doc' }, cache: { uri: 'file:///cache' } } }
})
const mockCalendar = { events: [] as Record<string, unknown>[] }
jest.mock('expo-calendar/legacy', () => ({
  createEventInCalendarAsync: async (e: Record<string, unknown>) => {
    mockCalendar.events.push(e)
    return { action: 'saved', id: null }
  },
  requestCalendarPermissionsAsync: async () => ({ granted: true }),
}))
const mockShared: string[] = []
jest.mock('expo-sharing', () => ({ shareAsync: async (uri: string) => void mockShared.push(uri), isAvailableAsync: async () => true }))
const mockPhone = { reasons: [] as string[] }
jest.mock('../../modules/talyvor-keys', () => ({
  isAvailable: () => true,
  sign: async (_: string, message: string, reason: string) => {
    mockPhone.reasons.push(reason)
    return `signed:${message}`
  },
  deleteKey: async () => undefined,
}))

// Everything that must never reach a log: the booking codes, the tickets' codes and a traveller's details.
const SECRETS = ['HT-4K7Q2', 'OT-88213', 'QR-OF-MAYA', 'PDF-OF-DANA', 'X9876543', '1990-04-02', 'Lindqvist', 'Icelandic', '2031-08-30']

const juno = { id: 'ag_1', name: 'Juno', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z', fiat_currency: 'EUR', wallet_kind: 'fiat' }
const inDays = (days: number, h: number, m: number) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  d.setHours(h, m, 0, 0)
  return d
}
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const item = (id: string, kind: string, title: string, from: Date, where: string): PlanItem => ({
  id,
  service: 'sandbox',
  ref: `test_${id}`,
  kind,
  day: ymd(from),
  title,
  where,
  from: from.toISOString(),
  price: { amount_minor: 10_000, currency: 'EUR' },
  source: 'Sandbox',
  test: true,
  state: 'booked',
  added_at: '2026-12-01T09:00:00Z',
})
const FLIGHT = item('it_flight', 'flights', 'London to Paris', inDays(2, 7, 40), 'Gate B14 · Seat 14A')
const CONCERT = item('it_concert', 'events', 'Nova Quartet', inDays(3, 20, 0), 'Salle Pleyel')
const PARIS: Plan = {
  id: 'pl_paris',
  agent_id: 'ag_1',
  title: 'Paris for two',
  people: 2,
  status: 'booked',
  created_at: '2026-12-01T09:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  days: [FLIGHT.day!, CONCERT.day!],
  items: [FLIGHT, CONCERT],
  totals: [{ currency: 'EUR', total_minor: 20_000, each_person_minor: 10_000, items: 2 }],
}
const ticket = (id: string, holder: string, content_type: string) => ({ id, holder, file_name: 'x', content_type, size: 20, created_at: '2026-12-01T10:00:00Z' })
const BOOKINGS: PlanBooking[] = [
  { id: 'bk_concert', item_id: 'it_concert', service: 'sandbox', service_name: 'Orbit Tickets', kind: 'events', title: 'Nova Quartet', price: null, booking_code: 'OT-88213', tickets: [ticket('tk_dana', 'Dana', 'application/pdf')], test: true, booked_at: '2026-12-01T10:00:00Z' },
  { id: 'bk_flight', item_id: 'it_flight', service: 'sandbox', service_name: 'Harbour Trips', kind: 'flights', title: 'London to Paris', price: null, booking_code: 'HT-4K7Q2', tickets: [ticket('tk_maya', 'Maya', 'image/png')], test: true, booked_at: '2026-12-01T10:00:00Z' },
]
const FILES: Record<string, [string, string]> = { tk_maya: ['image/png', 'QR-OF-MAYA'], tk_dana: ['application/pdf', 'PDF-OF-DANA'] }
const MAYA = { id: 'tr_maya', first_name: 'Maya', passport: 'Passport on file, ends 43', fields: { name: 'On file', passport_number: 'On file', passport_expiry: 'On file', date_of_birth: 'On file', nationality: 'On file' }, created_at: '2026-12-01T09:00:00Z' }
const MAYA_DETAILS = { given_names: 'Maya', surname: 'Lindqvist', date_of_birth: '1990-04-02', nationality: 'Icelandic', passport_number: 'X9876543', passport_expiry: '2031-08-30' }

let calls: { call: string; body: unknown }[] = []
let signal = true

/** The BFF as suite B69.33 and B69.50 answer for Lens B69.7, B69.8 and B69.48. `travellers403` is a role Lens refuses. */
function mockBff({ travellers403 = false, addRefused = false }: { travellers403?: boolean; addRefused?: boolean } = {}) {
  calls = []
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    if (!signal) throw new TypeError('Network request failed')
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const call = `${init.method ?? 'GET'} ${path}`
    calls.push({ call, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const file = /^GET \/api\/plans\/pl_paris\/bookings\/\w+\/tickets\/(\w+)$/.exec(call)
    if (file) return new Response(new TextEncoder().encode(FILES[file[1]!]![1]), { status: 200, headers: { 'Content-Type': FILES[file[1]!]![0] } })
    if (call.includes('/travellers') && travellers403) return json({ error: 'only the workspace owner reads travellers' }, 403)
    switch (call) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/workspace/name':
        return json({ id: 'ws_1', name: 'Maya Lind' })
      case 'GET /api/workspace/account':
        return json({ account_type: 'personal', money_kind: 'fiat' })
      case 'GET /api/workspace/areas':
        return json({ areas: [] })
      case 'GET /api/money/notices':
        return json({ settings: {}, notices: [] })
      case 'GET /api/money/payment-requests':
        return json({ requests: [] })
      case 'GET /api/wallets/capabilities':
        return json({ capabilities: [] })
      case 'GET /api/agents':
        return json({ workspace_balance_ulxc: 0, allocated_ulxc: 0, unallocated_ulxc: 0, spent_ulxc: 0, agents: [juno] })
      case 'GET /api/plans':
        return json({ plans: [PARIS] })
      case 'GET /api/plans/pl_paris/bookings':
        return json({ bookings: BOOKINGS })
      case 'GET /api/travellers':
        return json({ travellers: [MAYA] })
      case 'POST /api/travellers':
        return addRefused ? json({ error: 'economy: traveller: passport_expiry must be a date' }, 400) : json({ ...MAYA, id: 'tr_new', first_name: 'Dana' })
      case 'GET /api/traveller-sends':
        return json({ sends: [{ traveller_id: 'tr_maya', traveller: 'Maya', service_id: 'sandbox', service: 'Harbour Trips', plan_id: 'pl_paris', plan: 'Paris for two', sent_at: '2026-11-30T09:41:00Z' }] })
      case 'POST /api/travellers/tr_maya/show/challenge':
        return json({ challenge: 'ch_show_tr_maya', allow_credentials: [], user_verification: 'required' })
      case 'POST /api/travellers/tr_maya/show':
        return json({ traveller_id: 'tr_maya', details: MAYA_DETAILS })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
}

/** Every line the app wrote to its console. */
let logged: string[] = []
/** Every line written in every flow of this file, the refusals and airplane mode included. */
const allLogged: string[] = []
let flows = 0
/** The phone's files and key store as the online tickets test left them. */
let keptOnline: { files: Map<string, Uint8Array>; store: Map<string, string> } | null = null
beforeEach(() => {
  mockStore.clear()
  mockFiles.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  mockStore.set('talyvor.device-key', 'dk_1')
  mockStore.set('talyvor.device-workspace', 'ws_1')
  mockPhone.reasons = []
  mockCalendar.events = []
  mockShared.length = 0
  signal = true
  logged = []
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
    jest.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')))
})
afterEach(() => {
  allLogged.push(...logged)
  flows += 1
  jest.restoreAllMocks()
})

/** What is written on the phone, in the clear: its key store and its files. */
const onThePhone = () => [...mockStore.values(), ...[...mockFiles.values()].map((b) => Buffer.from(b).toString('latin1'))].join('\n')

const openTickets = async () => {
  await renderRouter('./src/app', { initialUrl: '/plans/pl_paris/tickets' })
  return screen.findByTestId('ticket-next')
}

describe('traveller details on the phone (screen 20)', () => {
  const openMaya = async () => {
    await renderRouter('./src/app', { initialUrl: '/settings/travellers' })
    await screen.findByText('Harbour Trips')
    await fireEvent.press(screen.getByText('Maya'))
    return within(await screen.findByTestId('traveller-sheet'))
  }
  const facts = (sheet: ReturnType<typeof within>) => sheet.getAllByTestId('traveller-fact').map((t) => t.props.children)

  test('every field is “On file” until Face ID signs exactly that traveller’s show challenge, then until Hide or closing', async () => {
    mockBff()
    let sheet = await openMaya()
    expect(screen.getByText('Kept locked in Talyvor.')).toBeTruthy()
    expect(screen.getByText('Passport on file, ends 43')).toBeTruthy()
    expect(screen.getByText('Traveller details are on file for Maya, so I can book.')).toBeTruthy()
    expect(screen.getByText('Juno never sees')).toBeTruthy()
    expect(screen.getByText('Harbour Trips')).toBeTruthy()
    expect(facts(sheet)).toEqual(['On file', 'On file, ends 43', 'On file', 'On file', 'On file'])
    expect(calls.some((c) => c.call.includes('/show'))).toBe(false)

    await fireEvent.press(sheet.getByText('Show with Face ID'))
    await waitFor(() => expect(facts(sheet)).toEqual(['Maya Lindqvist', 'X9876543', '2031-08-30', '1990-04-02', 'Icelandic']))
    expect(calls.filter((c) => c.call.startsWith('POST'))).toEqual([
      { call: 'POST /api/travellers/tr_maya/show/challenge', body: undefined },
      { call: 'POST /api/travellers/tr_maya/show', body: { assertion: { device_id: 'dk_1', challenge: 'ch_show_tr_maya', signature: 'signed:talyvor-device-v1:ch_show_tr_maya' } } },
    ])
    expect(mockPhone.reasons).toEqual(['Show Maya’s details'])
    // Never kept on the phone.
    for (const s of SECRETS) expect(onThePhone()).not.toContain(s)

    await fireEvent.press(sheet.getByText('Hide'))
    expect(facts(sheet)).toEqual(['On file', 'On file, ends 43', 'On file', 'On file', 'On file'])
    await fireEvent.press(sheet.getByText('Show with Face ID'))
    await waitFor(() => expect(facts(sheet)).toContain('X9876543'))
    await fireEvent.press(sheet.getByText('Done'))
    await fireEvent.press(screen.getByText('Maya'))
    sheet = within(await screen.findByTestId('traveller-sheet'))
    expect(facts(sheet)).toEqual(['On file', 'On file, ends 43', 'On file', 'On file', 'On file'])
  })

  test('a role Lens refuses gets no row under You', async () => {
    mockBff({ travellers403: true })
    await renderRouter('./src/app', { initialUrl: '/settings' })
    await screen.findByText('Link a computer')
    expect(screen.queryByText('Traveller details')).toBeNull()
  })

  test('a role Lens refuses gets nothing on the page', async () => {
    mockBff({ travellers403: true })
    await renderRouter('./src/app', { initialUrl: '/settings/travellers' })
    expect(await screen.findByText('Only the account’s owner keeps traveller details.')).toBeTruthy()
    expect(screen.queryByText('Add a traveller')).toBeNull()
  })

  test('the owner’s You has the row', async () => {
    mockBff()
    await renderRouter('./src/app', { initialUrl: '/settings' })
    expect(await screen.findByText('Traveller details')).toBeTruthy()
    expect(screen.getByText('Passports, kept locked · 1 traveller')).toBeTruthy()
  })

  test('a traveller added goes to Lens once, with only what was typed, and nothing remembers it', async () => {
    mockBff({ addRefused: true })
    await renderRouter('./src/app', { initialUrl: '/settings/travellers' })
    await fireEvent.press(await screen.findByText('Add a traveller'))
    const add = within(await screen.findByTestId('add-traveller'))
    const input = (label: string) => add.getByLabelText(label)
    for (const label of ['Given names', 'Surname', 'Passport number', 'Valid to']) {
      expect(input(label).props.autoComplete).toBe('off')
      expect(input(label).props.importantForAutofill).toBe('no')
    }
    await fireEvent.changeText(input('Given names'), 'Maya')
    await fireEvent.changeText(input('Surname'), 'Lindqvist')
    await fireEvent.changeText(input('Passport number'), 'X9876543')
    await fireEvent.changeText(input('Valid to'), '2031-08-30')
    await fireEvent.press(add.getByText('Keep it locked'))
    expect(await add.findByText('Passport_expiry must be a date.')).toBeTruthy()
    expect(calls.filter((c) => c.call === 'POST /api/travellers')).toEqual([{ call: 'POST /api/travellers', body: { given_names: 'Maya', surname: 'Lindqvist', passport_number: 'X9876543', passport_expiry: '2031-08-30' } }])
    for (const s of SECRETS) expect(onThePhone()).not.toContain(s)
  })
})

describe('tickets on the phone (screen 18)', () => {
  test('the next on top with its code, the rest by day, the booking codes, and no Wallet button', async () => {
    mockBff()
    const next = within(await openTickets())
    expect(next.getByText(/^NEXT · /)).toBeTruthy()
    expect(next.getByText('London to Paris')).toBeTruthy()
    expect(next.getByText('Maya')).toBeTruthy()
    expect(next.getByText('HT-4K7Q2')).toBeTruthy()
    await waitFor(() => expect(JSON.stringify(next.getByTestId('ticket-code').props)).toContain(`data:image/png;base64,${Buffer.from('QR-OF-MAYA').toString('base64')}`))
    expect(screen.getByText('Kept on this phone. They open without signal.')).toBeTruthy()
    expect(screen.getAllByTestId('tickets-day')).toHaveLength(2)
    // B57.290: each day's row says who, where and what is kept, as the reference's rows do.
    expect(screen.getByText('Maya · Gate B14 · Seat 14A · 1 ticket')).toBeTruthy()
    expect(screen.getByText('Dana · Salle Pleyel · 1 ticket')).toBeTruthy()
    const codes = within(screen.getByTestId('booking-codes'))
    expect(codes.getByText('Harbour Trips')).toBeTruthy()
    expect(codes.getByText('OT-88213')).toBeTruthy()
    // B57.290: a booking code in the phone's fixed-width face, as the reference's .mono.
    expect(codes.getByText('OT-88213').props.style.fontFamily).toBe(MONO)
    expect(screen.getByText('Only you see these. Juno knows a ticket exists, never its code. They are never on a shared page.')).toBeTruthy()
    // Wallet passes are off (Lens B69.18): no Wallet button at all, and one button for the calendar.
    expect(screen.queryByText(/Wallet/)).toBeNull()
    expect(next.getAllByRole('button').map((b) => b.props.accessibilityLabel ?? '')).not.toContain('Wallet')

    await fireEvent.press(next.getByText('Add to calendar'))
    await waitFor(() => expect(mockCalendar.events).toHaveLength(1))
    expect(mockCalendar.events[0]).toEqual({ title: 'London to Paris', startDate: new Date(FLIGHT.from!), endDate: new Date(new Date(FLIGHT.from!).getTime() + 3_600_000), location: 'Gate B14 · Seat 14A' })
  })

  test('the plan card says where they are', async () => {
    mockBff()
    await render(<PlanCard plan={PARIS} />)
    const row = await screen.findByTestId('plan-tickets')
    expect(within(row).getByText('Tickets and booking codes')).toBeTruthy()
    expect(within(row).getByText('2 items · work without signal')).toBeTruthy()
  })

  test('they are kept sealed on the phone, and a PDF opens from what was kept with no signal', async () => {
    mockBff()
    await openTickets()
    await waitFor(() => expect([...mockFiles.keys()].filter((k) => k.includes('talyvor-ticket-'))).toHaveLength(2))
    // Kept, but never in the clear.
    for (const s of SECRETS) expect(onThePhone()).not.toContain(s)

    signal = false
    // Dana's PDF opens from what was kept, and the copy it opened from is gone again.
    await fireEvent.press(screen.getAllByTestId('ticket-row')[1]!)
    await fireEvent.press(await screen.findByText('Ticket for Dana'))
    await waitFor(() => expect(mockShared).toEqual(['file:///cache/ticket.pdf']))
    expect(mockFiles.has('file:///cache/ticket.pdf')).toBe(false)
    keptOnline = { files: new Map(mockFiles), store: new Map(mockStore) }
  })

  test('they open in airplane mode, from what the phone kept', async () => {
    // The phone as the test before left it, opened with no signal at all.
    expect(keptOnline).not.toBeNull()
    for (const [k, v] of keptOnline!.files) mockFiles.set(k, v)
    for (const [k, v] of keptOnline!.store) mockStore.set(k, v)
    mockBff()
    signal = false
    const next = within(await openTickets())
    expect(next.getByText('HT-4K7Q2')).toBeTruthy()
    await waitFor(() => expect(JSON.stringify(next.getByTestId('ticket-code').props)).toContain(`data:image/png;base64,${Buffer.from('QR-OF-MAYA').toString('base64')}`))
    expect(within(screen.getByTestId('booking-codes')).getByText('OT-88213')).toBeTruthy()
    expect(screen.getByText('Kept on this phone. They open without signal.')).toBeTruthy()
    expect(calls).toEqual([])
  })

  test('a role Lens refuses gets nothing from the phone, even what was kept', async () => {
    for (const [k, v] of keptOnline!.files) mockFiles.set(k, v)
    for (const [k, v] of keptOnline!.store) mockStore.set(k, v)
    globalThis.fetch = jest.fn(async () => new Response(JSON.stringify({ error: 'only the workspace owner reads bookings' }), { status: 403 })) as unknown as typeof fetch
    await renderRouter('./src/app', { initialUrl: '/plans/pl_paris/tickets' })
    expect(await screen.findByText('Only the account’s owner sees tickets and booking codes.')).toBeTruthy()
    expect(screen.queryByText('HT-4K7Q2')).toBeNull()
  })
})

test('B57.290: a stay keeps its name and says when check-in opens, with its booking code when no ticket is kept', () => {
  const from = new Date(2026, 11, 11, 15, 0)
  const stay: PlanBooking = { id: 'bk_stay', item_id: 'it_stay', service: 'sandbox', service_name: 'Harbour Trips', kind: 'stays', title: 'Maison Verre, 2 nights', price: null, booking_code: 'HT-4K7Q2', tickets: [], test: true, booked_at: '2026-12-01T10:00:00Z' }
  expect(ticketRow(stay, { ...item('it_stay', 'stays', 'Maison Verre, 2 nights', from, 'Paris') })).toEqual({ title: 'Maison Verre, 2 nights', line: 'Check-in from 15:00 · booking HT-4K7Q2' })
  // A table kept under a name says the name in words, never "booking Under Lind".
  const table: PlanBooking = { ...stay, id: 'bk_table', item_id: 'it_table', service_name: 'Lune Tables', kind: 'tables', title: 'Chez Lune', booking_code: 'Under Lind' }
  expect(ticketRow(table, item('it_table', 'tables', 'Chez Lune', new Date(2026, 11, 13, 13, 0), 'A table for two'))).toEqual({ title: 'Chez Lune, 13:00', line: 'A table for two · under Lind' })
})

test('B57.290: a booking code two bookings share is listed once under Booking codes', () => {
  const flight = BOOKINGS[1]!
  const stay: PlanBooking = { ...flight, id: 'bk_stay', item_id: 'it_stay', kind: 'stays', title: 'Maison Verre', tickets: [] }
  expect(ticketsLaidOut({ items: [FLIGHT, CONCERT], bookings: [...BOOKINGS, stay] }).codes.map((b) => `${b.service_name} ${b.booking_code}`)).toEqual(['Harbour Trips HT-4K7Q2', 'Orbit Tickets OT-88213'])
})

test('no booking code, ticket code or traveller field reached a log in any flow above', () => {
  // This file's flows ran first, in order: tickets online, in airplane mode and refused; a traveller shown with Face ID,
  // hidden, refused and added with Lens's refusal. Nothing the app reports leaves the phone but through its console.
  expect(flows).toBe(12)
  const seen = allLogged.join('\n')
  for (const s of SECRETS) expect(seen).not.toContain(s)
})
