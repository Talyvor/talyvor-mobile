import type { BffClient } from '@talyvor/bff-client'

import { encryptCall } from '../call-encryption'
import { readChat } from '../chat-device'

// B68.50 — a call's key comes from the chat's MLS exporter on the phone, goes to LiveKit's key provider and nowhere
// else, and moves with the chat's epoch. The MLS itself is native/mls's (its Rust test of the same name); here a
// stand-in derives a secret per group, epoch, label and context for member phones only, as the exporter does.

let mockPhone = 'alice'
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => (k === 'talyvor.chat-device' ? `dev_${mockPhone}` : null),
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}))
jest.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n) }))

const mockChat = { epoch: 1, members: new Set(['alice', 'bob']) }
jest.mock('../../modules/talyvor-mls', () => {
  const bytes = (b: string) => Buffer.from(b, 'base64url')
  const b64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64url')
  const epoch = () => {
    const out = Buffer.alloc(8)
    out.writeBigUInt64BE(BigInt(mockChat.epoch))
    return b64(out)
  }
  const member = () => {
    if (!mockChat.members.has(mockPhone)) throw new Error('not a member of the group')
  }
  return {
    __esModule: true,
    Op: jest.requireActual('../../modules/talyvor-mls').Op,
    default: {
      call: async (op: number, args: string[]): Promise<string[]> => {
        switch (op) {
          case 16: {
            // A Commit from Lens: Carol joins, or Bob is removed (the message says which).
            const change = bytes(args[0]).toString()
            if (change === 'add carol') mockChat.members.add('carol')
            if (change === 'remove bob') mockChat.members.delete('bob')
            mockChat.epoch++
            return [b64('commit'), epoch(), b64(Uint8Array.of(0)), b64('alice-phone'), '', '']
          }
          case 17: {
            member()
            const [group, label, context, length] = args.map(bytes)
            const secret = jest.requireActual<typeof import('crypto')>('crypto').createHash('sha256').update(`${group}|${mockChat.epoch}|${label}|${context}`).digest()
            return [b64(secret.subarray(0, length.readUInt32BE()))]
          }
          case 19:
            member()
            return [epoch()]
          default:
            throw new Error(`op ${op} is not played here`)
        }
      },
    },
  }
})

/** LiveKit's key provider and E2EE manager as the phone holds them: what each was given, and nothing sent anywhere. */
const mockLiveKit = { keys: [] as { phone: string; key: Uint8Array; index?: number }[], managers: [] as boolean[], options: [] as object[], disposed: 0 }
jest.mock('@livekit/react-native', () => ({
  RNKeyProvider: class {
    constructor(mockOptions: object) {
      mockLiveKit.options.push(mockOptions)
    }
    async setSharedKey(key: Uint8Array, index?: number) {
      mockLiveKit.keys.push({ phone: mockPhone, key, index })
    }
    dispose() {
      mockLiveKit.disposed++
    }
  },
  RNE2EEManager: class {
    constructor(_: unknown, dataChannelEncryption: boolean) {
      mockLiveKit.managers.push(dataChannelEncryption)
    }
  },
}))

const group = Buffer.from('group:chat-1').toString('base64url')
const on = async <T>(phone: string, f: () => Promise<T>) => {
  mockPhone = phone
  return f()
}
const lastKey = (phone: string) => mockLiveKit.keys.filter((k) => k.phone === phone).at(-1)!.key
const hex = (k: Uint8Array) => Buffer.from(k).toString('hex')

/** Lens's delivery service as readChat asks it, recording every request the phone makes. */
function lens(messages: string[]) {
  const requests: unknown[] = []
  const client = {
    chatMessages: async (...args: unknown[]) => {
      requests.push(args)
      return { messages: messages.splice(0).map((m, i) => ({ seq: i + 1, message: Buffer.from(m).toString('base64url') })), more: false }
    },
  } as unknown as BffClient
  return { client, requests }
}

beforeEach(() => {
  mockChat.epoch = 1
  mockChat.members = new Set(['alice', 'bob'])
  mockLiveKit.keys = []
  mockLiveKit.managers = []
  mockLiveKit.options = []
  mockLiveKit.disposed = 0
})

test('two members derive the same call key, another call another, and a non-member none: its call does not start', async () => {
  const alice = await on('alice', () => encryptCall(group, 'call-1'))
  const bob = await on('bob', () => encryptCall(group, 'call-1'))
  expect(lastKey('alice')).toHaveLength(32)
  expect(hex(lastKey('bob'))).toBe(hex(lastKey('alice')))
  expect(mockLiveKit.keys.map((k) => k.index)).toEqual([0, 0])
  // Audio, video and data are all encrypted, under the one shared key and never LiveKit's ratchet.
  expect(mockLiveKit.managers).toEqual([true, true])
  expect(mockLiveKit.options[0]).toEqual({ sharedKey: true, ratchetWindowSize: 0 })

  await on('bob', () => encryptCall(group, 'call-2'))
  expect(hex(lastKey('bob'))).not.toBe(hex(lastKey('alice')))

  await expect(on('carol', () => encryptCall(group, 'call-1'))).rejects.toThrow('didn’t start')
  expect(mockLiveKit.keys.some((k) => k.phone === 'carol')).toBe(false)
  expect(mockLiveKit.disposed).toBe(1)
  alice.end()
  bob.end()
})

test('a new epoch during the call switches to the next key, and a phone that left loses the call', async () => {
  // One phone's call at a time: each phone runs its own app.
  const alice = await on('alice', () => encryptCall(group, 'call-1'))
  const first = hex(lastKey('alice'))

  // Carol joins: Alice's phone reads the Commit, and her call switches to the new epoch's key.
  await on('alice', () => readChat(lens(['add carol']).client, group, 0))
  await alice.keys.ready()
  const second = hex(lastKey('alice'))
  expect(second).not.toBe(first)

  // Reading again without a Commit keeps the key.
  const before = mockLiveKit.keys.length
  await on('alice', () => readChat(lens([]).client, group, 1))
  await alice.keys.ready()
  expect(mockLiveKit.keys).toHaveLength(before)
  alice.end()

  const carol = await on('carol', () => encryptCall(group, 'call-1'))
  expect(hex(lastKey('carol'))).toBe(second)
  carol.end()

  // Bob is removed: his phone reads it, can derive nothing, and its call ends.
  const lost = jest.fn()
  const bob = await on('bob', () => encryptCall(group, 'call-1', lost))
  expect(hex(lastKey('bob'))).toBe(second)
  await on('bob', () => readChat(lens(['remove bob']).client, group, 1))
  await bob.keys.ready()
  expect(lost).toHaveBeenCalledTimes(1)
  expect(mockLiveKit.keys.filter((k) => k.phone === 'bob')).toHaveLength(1)
  bob.end()
})

test('the call key never reaches a log or a request', async () => {
  const logged: unknown[] = []
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation((...a) => void logged.push(a)))
  const fetched: unknown[] = []
  const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (...a) => {
    fetched.push(a)
    return new Response('{}')
  })
  try {
    const call = await on('alice', () => encryptCall(group, 'call-1'))
    const { client, requests } = lens(['add carol'])
    await on('alice', () => readChat(client, group, 0))
    await call.keys.ready()
    call.end()

    expect(mockLiveKit.keys).toHaveLength(2)
    const seen = JSON.stringify([logged, fetched, requests], (_, v) => (v instanceof Uint8Array ? Array.from(v) : v))
    for (const { key } of mockLiveKit.keys) {
      const b = Buffer.from(key)
      for (const form of [b.toString('hex'), b.toString('base64'), b.toString('base64url'), Array.from(b).join(',')]) expect(seen).not.toContain(form)
    }
    expect(fetched).toEqual([])
  } finally {
    spies.forEach((s) => s.mockRestore())
    fetchSpy.mockRestore()
  }
})
