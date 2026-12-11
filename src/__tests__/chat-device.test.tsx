import type { BffClient, ChatDevice, ChatDeviceRegistration } from '@talyvor/bff-client'
import { BffError } from '@talyvor/bff-client'

import { chatDeviceReason, joinChats, readChat, sendText, startChat, thisChatDevice, turnOnChatDevice, trustPerson } from '../chat-device'

// B68.28 — the app's side of encrypted chats: this phone's device registered with Lens on the phone key's approval, its
// key packages given, a chat started, and words sent and read, through a delivery service played here as Lens does it.
// The MLS itself runs in modules/talyvor-mls (its Rust, iPhone and Android tests); here a stand-in keeps each phone's
// keys out of JavaScript just as the module does, so the test can prove nothing of them reaches storage or a log.

/** Which phone the code under test runs on: each has its own key store and secure storage. */
let mockPhone = 'alice'
const mockStores: Record<string, Map<string, string>> = { alice: new Map(), bob: new Map() }
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStores[mockPhone].get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStores[mockPhone].set(k, v),
  deleteItemAsync: async (k: string) => void mockStores[mockPhone].delete(k),
}))
jest.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(mockPhone.length) }))
jest.mock('../keys', () => ({
  ...jest.requireActual('../keys'),
  signWithThisPhone: async (_: unknown, challenge: string, reason: string) => ({ device_id: 'dk_phone', challenge, signature: `signed:${reason}` }),
}))

const b64 = (s: string) => Buffer.from(s).toString('base64url')
const str = (b: string) => Buffer.from(b, 'base64url').toString()

/** The native module as each phone holds it: keys and groups live here, never in what it answers. */
const mockNative = {
  secrets: new Set<string>(),
  devices: {} as Record<string, { identity: string; trusted: Set<string>; groups: Set<string> } | undefined>,
  sealed: new Map<string, { group: string; sender: string; words: string }>(),
  pending: new Map<string, string[]>(),
}
jest.mock('../../modules/talyvor-mls', () => {
  const keysOf = (identity: string) => ({ identity, signatureKey: b64(`sig:${identity}`), credential: b64(`cred:${identity}`) })
  const me = () => mockNative.devices[mockPhone] ?? (() => { throw new Error('this phone has no chat device yet') })()
  return {
    __esModule: true,
    Op: jest.requireActual('../../modules/talyvor-mls').Op,
    default: {
      open: async () => (mockNative.devices[mockPhone] ? keysOf(mockNative.devices[mockPhone]!.identity) : null),
      create: async (identity: string) => {
        mockNative.devices[mockPhone] = { identity, trusted: new Set(), groups: new Set() }
        mockNative.secrets.add(`private key of ${identity}`)
        return keysOf(identity)
      },
      erase: async () => void (mockNative.devices[mockPhone] = undefined),
      call: async (op: number, args: string[]): Promise<string[]> => {
        const d = me()
        switch (op) {
          case 5: return Array.from({ length: Buffer.from(args[0], 'base64url').readUInt32BE() }, (_, i) => b64(`kp:${d.identity}:${i}`))
          case 6: return [b64(`kp:${d.identity}:last`)]
          case 7: d.trusted.add(str(args[0]).slice(5)); return [b64(str(args[0]).slice(5))]
          case 9: { const g = b64(`group:${d.identity}`); d.groups.add(g); return [g] }
          case 10: {
            const joining = args.slice(1).map((kp) => str(kp).split(':')[1])
            if (joining.some((j) => !d.trusted.has(j))) throw new Error('the message was refused: unknown device')
            mockNative.pending.set(args[0], joining)
            return [b64(`commit:${args[0]}`), b64(`welcome:${args[0]}:${joining.join(',')}`)]
          }
          case 12: mockNative.pending.delete(args[0]); return [b64('\0\0\0\0\0\0\0\x01')]
          case 13: mockNative.pending.delete(args[0]); return []
          case 14: {
            const [, group, to] = str(args[0]).split(':')
            if (!to.split(',').includes(d.identity)) throw new Error('the message was refused: welcome')
            d.groups.add(group)
            return [group]
          }
          case 15: {
            const token = b64(`ct${mockNative.sealed.size}`)
            mockNative.sealed.set(token, { group: args[0], sender: d.identity, words: str(args[1]) })
            return [token]
          }
          case 16: {
            const m = mockNative.sealed.get(args[0])
            if (!m || !d.groups.has(m.group)) throw new Error('the message was refused: could not verify or decrypt')
            return m.sender === d.identity ? [b64('own')] : [b64('application'), b64(m.sender), b64(m.words)]
          }
          default: throw new Error(`op ${op} is not played here`)
        }
      },
    },
  }
})

/** Lens's chat devices and delivery service (B68.21, B68.22) through the BFF: it keeps public keys and ciphertext. */
function lensStub() {
  const devices: (ChatDevice & { user: string; packages: string[] })[] = []
  const messages = new Map<string, { seq: number; message: string }[]>()
  const welcomes: { id: number; device: string; welcome: string }[] = []
  const calls: { path: string; body?: unknown }[] = []
  let refuseNextCommit = false
  const live = (user: string) => devices.filter((d) => d.user === user && !d.revoked_at)
  const client = (user: string) =>
    ({
      chatDeviceChallenge: async (signature_key: string) => {
        calls.push({ path: 'challenge', body: { signature_key } })
        return { challenge: `ch-${devices.length}`, first: live(user).length === 0, credential_ids: [], approving_devices: live(user).map((d) => d.id) }
      },
      registerChatDevice: async (r: ChatDeviceRegistration) => {
        calls.push({ path: 'register', body: r })
        const d = { id: `cdev_${devices.length + 1}`, user, name: r.name, ciphersuite: r.ciphersuite, signature_key: r.signature_key, credential: r.credential,
          added_at: '', approved_with: 'device_key', key_packages_held: 0, has_last_resort: false, packages: [] as string[] }
        devices.push(d)
        return { device: d, version: devices.length }
      },
      chatDevices: async () => devices.filter((d) => d.user === user).map((d) => ({ ...d, key_packages_held: d.packages.filter((p) => !str(p).endsWith(':last')).length })),
      revokeChatDevice: async (id: string) => {
        calls.push({ path: 'revoke', body: id })
        devices.find((d) => d.id === id)!.revoked_at = 'now'
        return { version: devices.length }
      },
      uploadChatKeyPackages: async (id: string, kps: string[]) => {
        const d = devices.find((x) => x.id === id && x.user === user)!
        d.packages.push(...kps)
        d.has_last_resort ||= kps.some((p) => str(p).endsWith(':last'))
        return { held: d.packages.length }
      },
      chatPeopleDevices: async (who: string) => ({ user_id: who, version: 1, devices: live(who).map((d) => ({ device_id: d.id, ciphersuite: 1, signature_key: d.signature_key, credential: d.credential })) }),
      claimChatKeyPackages: async (who: string) => ({
        user_id: who, version: 1,
        devices: live(who).map((d) => ({ device_id: d.id, ciphersuite: 1, signature_key: d.signature_key, credential: d.credential, key_package: d.packages.shift() })),
      }),
      createChatGroup: async (device: string, group: string) => {
        messages.set(group, [])
        return { epoch: 0 }
      },
      postChatMessage: async (device: string, group: string, message: string, welcome?: string) => {
        calls.push({ path: 'post', body: { device, group, message, welcome } })
        if (welcome && refuseNextCommit) {
          refuseNextCommit = false
          throw new BffError(409, '/api/chat/groups/x/messages', 'that epoch is gone')
        }
        const log = messages.get(group)!
        log.push({ seq: log.length + 1, message })
        if (welcome) for (const d of live('bob')) welcomes.push({ id: welcomes.length + 1, device: d.id, welcome })
        return { seq: log.length, epoch: 1 }
      },
      chatMessages: async (device: string, group: string, after: number) => ({
        epoch: 1, more: false,
        messages: (messages.get(group) ?? []).filter((m) => m.seq > after).map((m) => ({ ...m, epoch: 1, kind: 'application' as const, sent_at: '' })),
      }),
      chatWelcomes: async (device: string, after: number) => welcomes.filter((w) => w.device === device && w.id > after).map((w) => ({ id: w.id, welcome: w.welcome, sent_at: '' })),
    }) as unknown as BffClient
  return { client, devices, messages, calls, refuseNextCommit: () => void (refuseNextCommit = true) }
}

const logged: unknown[][] = []
beforeEach(() => {
  mockPhone = 'alice'
  Object.values(mockStores).forEach((s) => s.clear())
  mockNative.devices = {}
  mockNative.sealed.clear()
  logged.length = 0
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) jest.spyOn(console, level).mockImplementation((...a) => void logged.push(a))
})

test("the phone's device registers with Lens on the phone key's approval and gives Lens its key packages", async () => {
  const lens = lensStub()
  const id = await turnOnChatDevice(lens.client('u_alice'))
  expect(id).toBe('cdev_1')
  const register = lens.calls.find((c) => c.path === 'register')!.body as ChatDeviceRegistration
  const keys = mockNative.devices.alice!
  expect(register).toEqual({
    name: expect.any(String), ciphersuite: 1, signature_key: b64(`sig:${keys.identity}`), credential: b64(`cred:${keys.identity}`),
    challenge: 'ch-0', assertion: { device_id: 'dk_phone', challenge: 'ch-0', signature: `signed:${chatDeviceReason}` },
  })
  expect(lens.devices[0].packages).toHaveLength(21)
  expect(lens.devices[0].has_last_resort).toBe(true)

  // Turned on again, it is the same device; Lens is given packages only when it runs low.
  expect(await turnOnChatDevice(lens.client('u_alice'))).toBe('cdev_1')
  expect(lens.calls.filter((c) => c.path === 'register')).toHaveLength(1)
  expect(lens.devices[0].packages).toHaveLength(21)
})

test('a phone whose keys were lost revokes its old device and registers again; a second phone is added from the first', async () => {
  const lens = lensStub()
  await turnOnChatDevice(lens.client('u_alice'))
  mockNative.devices.alice = undefined
  expect(await turnOnChatDevice(lens.client('u_alice'))).toBe('cdev_2')
  expect(lens.calls.filter((c) => c.path === 'revoke').map((c) => c.body)).toEqual(['cdev_1'])

  mockPhone = 'bob'
  await expect(turnOnChatDevice(lens.client('u_alice'))).rejects.toThrow('Add this phone from a phone you already chat on.')
  expect(await thisChatDevice()).toBeNull()
  expect(lens.devices).toHaveLength(2)
})

test('two phones start a chat and exchange words through the delivery service, which holds only ciphertext', async () => {
  const lens = lensStub()
  mockPhone = 'bob'
  await turnOnChatDevice(lens.client('bob'))
  mockPhone = 'alice'
  await turnOnChatDevice(lens.client('alice'))

  const group = await startChat(lens.client('alice'), 'bob')
  await sendText(lens.client('alice'), group, 'Lunch at one?')
  const stored = [...lens.messages.get(group)!.values()].map((m) => str(m.message))
  expect(stored.join(' ')).not.toContain('Lunch')

  mockPhone = 'bob'
  await trustPerson(lens.client('bob'), 'alice')
  const joined = await joinChats(lens.client('bob'), 0)
  expect(joined).toEqual({ groups: [group], last: 1 })
  const read = await readChat(lens.client('bob'), group, 0)
  expect(read.lines).toEqual([{ seq: 2, kind: 'text', sender: b64(mockNative.devices.alice!.identity), words: 'Lunch at one?' }])
  await sendText(lens.client('bob'), group, 'Yes')

  mockPhone = 'alice'
  expect((await readChat(lens.client('alice'), group, read.last)).lines.map((l) => l.kind === 'text' && l.words)).toEqual(['Yes'])
})

test("a chat whose first Commit Lens refuses is left as it was: the phone drops the Commit and sends nothing more", async () => {
  const lens = lensStub()
  mockPhone = 'bob'
  await turnOnChatDevice(lens.client('bob'))
  mockPhone = 'alice'
  await turnOnChatDevice(lens.client('alice'))
  lens.refuseNextCommit()
  await expect(startChat(lens.client('alice'), 'bob')).rejects.toThrow('that epoch is gone')
  expect(mockNative.pending.size).toBe(0)
  expect(lens.calls.filter((c) => c.path === 'post')).toHaveLength(1)
})

test('no key reaches secure storage, a request or a log: only the device id is kept', async () => {
  const lens = lensStub()
  mockPhone = 'bob'
  await turnOnChatDevice(lens.client('bob'))
  mockPhone = 'alice'
  await turnOnChatDevice(lens.client('alice'))
  const group = await startChat(lens.client('alice'), 'bob')
  await sendText(lens.client('alice'), group, 'Lunch at one?')

  expect([...mockStores.alice.entries()]).toEqual([['talyvor.chat-device', 'cdev_2']])
  expect([...mockStores.bob.entries()]).toEqual([['talyvor.chat-device', 'cdev_1']])
  const seen = JSON.stringify([...mockStores.alice, ...mockStores.bob, lens.calls, logged])
  for (const secret of mockNative.secrets) expect(seen).not.toContain(secret)
  expect(logged).toEqual([])
})
