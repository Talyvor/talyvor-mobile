import { BffError, createBffClient } from '@talyvor/bff-client'

import { signChatDeviceSession } from '../chat-device'

// B50.74 — since Lens B50.73 every chat call naming a device carries that device's session token in Chat-Device-Token,
// or Lens answers 403. The phone opens the session with its chat device's own key (native/mls, Op.signSession): a
// challenge through the BFF (suite B50.75), the device's signature over it, and a token for 15 minutes, kept in memory.

const mockCalls: { op: number; args: string[] }[] = []
jest.mock('../../modules/talyvor-mls', () => ({
  __esModule: true,
  Op: jest.requireActual('../../modules/talyvor-mls').Op,
  default: {
    call: async (op: number, args: string[]) => {
      mockCalls.push({ op, args })
      return ['c2lnbmVk']
    },
  },
}))

const b64 = (s: string) => Buffer.from(s).toString('base64url')

type Sent = { method: string; path: string; token: string | null; body?: string }

/** The BFF as Lens answers through it: a session per signed challenge, and a 403 naming the session for a stale token. */
function bff(now: () => number) {
  const sent: Sent[] = []
  const live = new Set<string>()
  let n = 0
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const path = url.replace('https://bff.test', '')
    const headers = init.headers as Record<string, string>
    const token = headers['Chat-Device-Token'] ?? null
    sent.push({ method: init.method!, path, token, body: init.body as string | undefined })
    const json = (status: number, body: object) => new Response(JSON.stringify(body), { status })
    if (path.endsWith('/session/challenge')) return json(200, { challenge: `ch${++n}` })
    if (path.endsWith('/session')) {
      const { challenge, signature } = JSON.parse(init.body as string) as { challenge: string; signature: string }
      const t = `cdst_${challenge}_${signature}`
      live.add(t)
      return json(201, { token: t, expires_at: new Date(now() + 15 * 60_000).toISOString() })
    }
    if (!token || !live.has(token))
      return json(403, { error: "economy: this device's session is missing or has ended: open one with the device's key" })
    return json(200, { epoch: 1, messages: [], more: false, welcomes: [] })
  }) as unknown as typeof fetch
  return { sent, live, fetchImpl }
}

const calls = (sent: Sent[]) => sent.map((s) => `${s.method} ${s.path.split('?')[0]}${s.token ? ` [${s.token}]` : ''}`)

let clock = Date.parse('2026-12-13T07:00:00Z')
beforeEach(() => {
  clock = Date.parse('2026-12-13T07:00:00Z')
  jest.spyOn(Date, 'now').mockImplementation(() => clock)
  mockCalls.length = 0
})
afterEach(() => jest.restoreAllMocks())

test("the phone's chat device signs Lens's session message with its own key", async () => {
  expect(await signChatDeviceSession('ch1', 'cdev_7Kq')).toBe('c2lnbmVk')
  expect(mockCalls).toEqual([{ op: 26, args: [b64('ch1'), b64('cdev_7Kq')] }])
})

test('a call naming the device opens one session first and carries its token, as do the calls after it', async () => {
  const { sent, fetchImpl } = bff(() => clock)
  const sign = jest.fn(async (challenge: string, deviceId: string) => `sig-${challenge}-${deviceId}`)
  const client = createBffClient('https://bff.test', () => 'person', fetchImpl, undefined, sign)

  await Promise.all([client.chatMessages('cdev_1', 'g1', 0), client.chatWelcomes('cdev_1', 0)])
  await client.postChatMessage('cdev_1', 'g1', 'bWVzc2FnZQ')

  expect(sign).toHaveBeenCalledTimes(1)
  expect(sign).toHaveBeenCalledWith('ch1', 'cdev_1')
  expect(JSON.parse(sent[1].body!)).toEqual({ challenge: 'ch1', signature: 'sig-ch1-cdev_1' })
  expect(calls(sent)).toEqual([
    'POST /api/chat/devices/cdev_1/session/challenge',
    'POST /api/chat/devices/cdev_1/session',
    'GET /api/chat/groups/g1/messages [cdst_ch1_sig-ch1-cdev_1]',
    'GET /api/chat/devices/cdev_1/welcomes [cdst_ch1_sig-ch1-cdev_1]',
    'POST /api/chat/groups/g1/messages [cdst_ch1_sig-ch1-cdev_1]',
  ])
})

test("a 403 naming the device's session opens a new session and sends the call once more, and only once", async () => {
  const { sent, live, fetchImpl } = bff(() => clock)
  const client = createBffClient('https://bff.test', () => 'person', fetchImpl, undefined, async (c) => `sig-${c}`)
  await client.chatMessages('cdev_1', 'g1', 0)
  live.clear() // Lens ended the session (the device was signed out elsewhere, or Lens restarted its clock)
  sent.length = 0

  await expect(client.chatMessages('cdev_1', 'g1', 3)).resolves.toEqual({ epoch: 1, messages: [], more: false, welcomes: [] })
  expect(calls(sent)).toEqual([
    'GET /api/chat/groups/g1/messages [cdst_ch1_sig-ch1]',
    'POST /api/chat/devices/cdev_1/session/challenge',
    'POST /api/chat/devices/cdev_1/session',
    'GET /api/chat/groups/g1/messages [cdst_ch2_sig-ch2]',
  ])

  // A call Lens refuses again with a new session is not sent a third time.
  const stale = bff(() => clock)
  stale.live.add = () => stale.live // Lens keeps no session it opens
  const never = createBffClient('https://bff.test', () => 'person', stale.fetchImpl, undefined, async () => 'sig')
  await expect(never.chatWelcomes('cdev_1', 0)).rejects.toEqual(expect.objectContaining({ status: 403 }))
  expect(calls(stale.sent).filter((c) => c.startsWith('GET'))).toHaveLength(2)
})

test('a session is renewed a minute before it ends; another 403 is not mistaken for it', async () => {
  const { sent, fetchImpl } = bff(() => clock)
  const client = createBffClient('https://bff.test', () => 'person', fetchImpl, undefined, async (c) => `sig-${c}`)
  await client.chatWelcomes('cdev_1', 0)
  clock += 14 * 60_000 + 1
  await client.chatWelcomes('cdev_1', 0)
  expect(calls(sent).filter((c) => c.startsWith('GET'))).toEqual([
    'GET /api/chat/devices/cdev_1/welcomes [cdst_ch1_sig-ch1]',
    'GET /api/chat/devices/cdev_1/welcomes [cdst_ch2_sig-ch2]',
  ])

  const other = createBffClient(
    'https://bff.test',
    () => 'person',
    (async (url: string) =>
      url.includes('/session')
        ? new Response(JSON.stringify({ challenge: 'c', token: 't', expires_at: new Date(clock + 900_000).toISOString() }), { status: 201 })
        : new Response(JSON.stringify({ error: 'chat devices are the person’s own' }), { status: 403 })) as unknown as typeof fetch,
    undefined,
    async () => 'sig',
  )
  const err = await other.chatBackup('cdev_1').catch((e: unknown) => e)
  expect(err).toBeInstanceOf(BffError)
  expect((err as BffError).sentence).toBe('chat devices are the person’s own')
})
