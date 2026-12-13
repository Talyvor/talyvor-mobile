import type { BffClient, ChatDeviceRegistration } from '@talyvor/bff-client'

import TalyvorMls from '../../modules/talyvor-mls'
import { joinChats, sendText, turnOnChatDevice } from '../chat-device'
import { markPersonChatRead, openMedia, openPersonChat, plansSeen, sendMedia, sendPlan, sendWords, type Line } from '../person-chat'
import { planLink } from '../plan-services'

// B68.30 — a chat with a person between two simulated phones, through a delivery service and media store played here
// as Lens does them (B68.22, B68.24). Words, a photo and a voice note go from one phone to the other; the stub is then
// searched for anything readable. The MLS runs in modules/talyvor-mls (its own Rust, iPhone and Android tests): the
// stand-in here keeps every plaintext inside the "phone" that sealed it. The media seal is the real AES-256-GCM.

/** Which phone the code under test runs on: each has its own key store, secure storage and history. */
let mockPhone = 'alice'
const mockStores: Record<string, Map<string, string>> = {}
const store = () => (mockStores[mockPhone] ??= new Map())
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => store().get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void store().set(k, v),
  deleteItemAsync: async (k: string) => void store().delete(k),
}))
jest.mock('../chat-store', () => ({
  loadChatStore: async () => store().get('history') ?? null,
  saveChatStore: async (json: string) => void store().set('history', json),
  eraseChatStore: async () => void store().delete('history'),
  MEDIA_FILE: 'talyvor-media-',
}))
jest.mock('expo-crypto', () => {
  const nc = jest.requireActual('crypto') as typeof import('crypto')
  class AESEncryptionKey {
    raw: Buffer
    constructor(raw: Buffer) {
      this.raw = raw
    }
    static generate = async () => new AESEncryptionKey(nc.randomBytes(32))
    static import = async (b: Uint8Array) => new AESEncryptionKey(Buffer.from(b))
    bytes = async () => new Uint8Array(this.raw)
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
    getRandomBytes: (n: number) => new Uint8Array(n).fill(mockPhone.length),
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
jest.mock('../keys', () => ({
  ...jest.requireActual('../keys'),
  signWithThisPhone: async (_: unknown, challenge: string, reason: string) => ({ device_id: 'dk_phone', challenge, signature: `signed:${reason}` }),
}))

const b64 = (s: string) => Buffer.from(s).toString('base64url')
const str = (b: string) => Buffer.from(b, 'base64url').toString()

/** The native module as each phone holds it: keys, groups and every plaintext live here, never in what it answers. */
const mockNative = {
  devices: {} as Record<string, { identity: string; trusted: Set<string>; groups: Set<string> } | undefined>,
  members: new Map<string, Set<string>>(),
  sealed: new Map<string, { group: string; sender: string; words: string; to: Set<string> }>(),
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
        return keysOf(identity)
      },
      erase: async () => void (mockNative.devices[mockPhone] = undefined),
      call: async (op: number, args: string[]): Promise<string[]> => {
        const d = me()
        switch (op) {
          case 5: return Array.from({ length: Buffer.from(args[0], 'base64url').readUInt32BE() }, (_, i) => b64(`kp:${d.identity}:${i}`))
          case 6: return [b64(`kp:${d.identity}:last`)]
          case 7: d.trusted.add(str(args[0]).slice(5)); return [b64(str(args[0]).slice(5))]
          case 9: { const g = b64(`group:${d.identity}`); d.groups.add(g); mockNative.members.set(g, new Set([d.identity])); return [g] }
          case 10: {
            const joining = args.slice(1).map((kp) => str(kp).split(':')[1])
            if (joining.some((j) => !d.trusted.has(j))) throw new Error('the message was refused: unknown device')
            mockNative.pending.set(args[0], joining)
            return [b64(`commit:${args[0]}`), b64(`welcome:${args[0]}:${joining.join(',')}`)]
          }
          case 12: for (const j of mockNative.pending.get(args[0]) ?? []) mockNative.members.get(args[0])!.add(j); mockNative.pending.delete(args[0]); return [b64('\0\0\0\0\0\0\0\x01')]
          case 13: mockNative.pending.delete(args[0]); return []
          case 14: {
            const [, group, to] = str(args[0]).split(':')
            if (!to.split(',').includes(d.identity)) throw new Error('the message was refused: welcome')
            d.groups.add(group)
            return [group]
          }
          case 15: {
            const token = b64(`ct${mockNative.sealed.size}`)
            mockNative.sealed.set(token, { group: args[0], sender: d.identity, words: str(args[1]), to: new Set(mockNative.members.get(args[0])) })
            return [token]
          }
          case 16: {
            const m = mockNative.sealed.get(args[0])
            // A device opens only what was sealed for it: one added later can't read what came before it.
            if (!m || !d.groups.has(m.group) || !m.to.has(d.identity)) throw new Error('the message was refused: could not verify or decrypt')
            return m.sender === d.identity ? [b64('own')] : [b64('application'), b64(m.sender), b64(m.words)]
          }
          case 18: return [...(mockNative.members.get(args[0]) ?? [])].map(b64)
          default: throw new Error(`op ${op} is not played here`)
        }
      },
    },
  }
})

/** Lens's chat devices, delivery service and media store through the BFF: it keeps public keys and ciphertext. */
function lensStub() {
  const devices: { id: string; user: string; signature_key: string; credential: string; revoked_at?: string; packages: string[] }[] = []
  const messages = new Map<string, { seq: number; message: string }[]>()
  const welcomes: { id: number; device: string; welcome: string }[] = []
  const media = new Map<string, { token: string; bytes: Buffer }>()
  /** Everything a phone handed Lens, as Lens got it. */
  const got: string[] = []
  const live = (user: string) => devices.filter((d) => d.user === user && !d.revoked_at)
  const identityOf = (d: { credential: string }) => str(d.credential).slice(5)
  const client = (user: string) =>
    ({
      chatDeviceChallenge: async () => ({ challenge: `ch-${devices.length}`, first: true, credential_ids: [], approving_devices: [] }),
      registerChatDevice: async (r: ChatDeviceRegistration) => {
        got.push(JSON.stringify(r))
        const d = { id: `cdev_${devices.length + 1}`, user, signature_key: r.signature_key, credential: r.credential, packages: [] as string[] }
        devices.push(d)
        return { device: { ...d, name: r.name, ciphersuite: 1, added_at: '', approved_with: 'device_key', key_packages_held: 0, has_last_resort: false }, version: devices.length }
      },
      chatDevices: async () =>
        devices.filter((d) => d.user === user).map((d) => ({ ...d, key_packages_held: d.packages.filter((p) => !str(p).endsWith(':last')).length, has_last_resort: d.packages.some((p) => str(p).endsWith(':last')) })),
      uploadChatKeyPackages: async (id: string, kps: string[]) => {
        got.push(JSON.stringify(kps))
        devices.find((x) => x.id === id)!.packages.push(...kps)
        return { held: 0 }
      },
      chatPeopleDevices: async (who: string) => ({ user_id: who, version: 1, devices: live(who).map((d) => ({ device_id: d.id, ciphersuite: 1, signature_key: d.signature_key, credential: d.credential })) }),
      claimChatKeyPackages: async (who: string) => ({
        user_id: who, version: 1,
        devices: live(who).map((d) => ({ device_id: d.id, ciphersuite: 1, signature_key: d.signature_key, credential: d.credential, key_package: d.packages.shift() })),
      }),
      createChatGroup: async (_: string, group: string) => {
        messages.set(group, [])
        return { epoch: 0 }
      },
      postChatMessage: async (device: string, group: string, message: string, welcome?: string, ids?: string[]) => {
        got.push(JSON.stringify({ device, group, message, welcome, ids }))
        const log = messages.get(group)!
        log.push({ seq: log.length + 1, message })
        if (welcome) {
          const to = str(welcome).split(':')[2].split(',')
          for (const d of devices) if (to.includes(identityOf(d))) welcomes.push({ id: welcomes.length + 1, device: d.id, welcome })
        }
        return { seq: log.length, epoch: 1 }
      },
      chatMessages: async (_: string, group: string, after: number) => ({
        epoch: 1, more: false,
        messages: (messages.get(group) ?? []).filter((m) => m.seq > after).map((m) => ({ ...m, epoch: 1, kind: 'application' as const, sent_at: '' })),
      }),
      chatWelcomes: async (device: string, after: number) => welcomes.filter((w) => w.device === device && w.id > after).map((w) => ({ id: w.id, welcome: w.welcome, sent_at: '' })),
      uploadChatMedia: async (_: string, sealed: Uint8Array) => {
        const id = `cmed_${media.size + 1}`
        media.set(id, { token: `tok${media.size + 1}`, bytes: Buffer.from(sealed) })
        return { id, token: `tok${media.size}`, bytes: sealed.length }
      },
      chatMedia: async (_: string, id: string, token: string) => {
        const m = media.get(id)
        if (!m || m.token !== token) throw new Error('404')
        return new Uint8Array(m.bytes)
      },
    }) as unknown as BffClient
  /** Every byte Lens holds or was handed, in the forms someone could read it in. */
  const everything = () => {
    const blobs = [...media.values()].map((m) => m.bytes)
    return [...got, ...[...messages.values()].flat().map((m) => m.message), ...welcomes.map((w) => w.welcome), ...blobs.map((b) => b.toString('latin1')), ...blobs.map((b) => b.toString('base64')), ...blobs.map((b) => b.toString('base64url'))].join('\n')
  }
  return { client, media, everything }
}

const on = async (phone: string, f: () => Promise<unknown>) => {
  mockPhone = phone
  return f()
}

const photo = Buffer.from('JPEG of the dinner receipt, table 12, total 240.00')
const voice = Buffer.from('AAC of “Paid. See you in Lisbon.”')
const words = 'Dinner came to $240.00. Can you send me your half?'
const said = (lines: Line[]) => lines.map((l) => [l.from, l.said.t, l.said.t === 'text' ? l.said.words : l.said.t === 'device' ? l.said.added : ''])

beforeEach(() => {
  mockPhone = 'alice'
  for (const k of Object.keys(mockStores)) delete mockStores[k]
  mockNative.devices = {}
  mockNative.members.clear()
  mockNative.sealed.clear()
})

test('words, a photo and a voice note go between two phones, and nothing readable reaches Lens', async () => {
  const lens = lensStub()
  const alice = lens.client('cp_alice')
  const bob = lens.client('cp_bob')
  await on('alice', () => turnOnChatDevice(alice))
  await on('bob', () => turnOnChatDevice(bob))

  // Alice opens a chat with Bob, which starts it, and sends words, a photo and a voice note.
  await on('alice', () => openPersonChat(alice, 'cp_bob'))
  await on('alice', () => sendWords(alice, 'cp_bob', words))
  await on('alice', () => sendMedia(alice, 'cp_bob', new Uint8Array(photo), { t: 'photo', width: 1200, height: 900 }))
  await on('alice', () => sendMedia(alice, 'cp_bob', new Uint8Array(voice), { t: 'voice', ms: 14_000 }))

  // Bob's phone joins the chat and opens all three.
  const got = (await on('bob', () => openPersonChat(bob, 'cp_alice'))) as Awaited<ReturnType<typeof openPersonChat>>
  expect(said(got.lines)).toEqual([['them', 'text', words], ['them', 'photo', ''], ['them', 'voice', '']])
  expect(got.unread).toBe(3)
  const [p, v] = [got.lines[1].said, got.lines[2].said]
  if (p.t !== 'photo' || v.t !== 'voice') throw new Error('not media')
  expect(p).toMatchObject({ width: 1200, height: 900 })
  expect(v.ms).toBe(14_000)
  expect(Buffer.from((await on('bob', () => openMedia(bob, p.media))) as Uint8Array)).toEqual(photo)
  expect(Buffer.from((await on('bob', () => openMedia(bob, v.media))) as Uint8Array)).toEqual(voice)

  // Read state stays on the phone: read once, nothing unread after.
  await on('bob', () => markPersonChatRead('cp_alice'))
  await on('bob', () => sendWords(bob, 'cp_alice', 'Paid. See you in Lisbon.'))
  expect(((await on('bob', () => openPersonChat(bob, 'cp_alice'))) as { unread: number }).unread).toBe(0)
  const back = (await on('alice', () => openPersonChat(alice, 'cp_bob'))) as Awaited<ReturnType<typeof openPersonChat>>
  expect(said(back.lines).at(-1)).toEqual(['them', 'text', 'Paid. See you in Lisbon.'])

  // Lens holds ciphertext only: never the words, the photo, the voice note, or a key that opens them.
  const all = lens.everything()
  expect(lens.media.size).toBe(2)
  for (const secret of [words, 'Paid. See you in Lisbon.', 'Dinner', photo.toString(), photo.toString('base64'), voice.toString(), voice.toString('base64'), 'Lisbon'])
    expect(all).not.toContain(secret)
  for (const key of [p.media.key, v.media.key, Buffer.from(p.media.key, 'base64url').toString('base64')]) expect(all).not.toContain(key)
})

test('a new device in the other person’s list joins the chat and leaves one line in it', async () => {
  const lens = lensStub()
  const alice = lens.client('cp_alice')
  const bob = lens.client('cp_bob')
  await on('alice', () => turnOnChatDevice(alice))
  await on('bob', () => turnOnChatDevice(bob))
  await on('alice', () => openPersonChat(alice, 'cp_bob'))
  await on('alice', () => sendWords(alice, 'cp_bob', 'Before your new phone'))
  await on('bob', () => openPersonChat(bob, 'cp_alice'))

  // Bob adds a second phone.
  await on('bob2', () => turnOnChatDevice(bob))

  const seen = (await on('alice', () => openPersonChat(alice, 'cp_bob'))) as Awaited<ReturnType<typeof openPersonChat>>
  expect(said(seen.lines)).toEqual([['me', 'text', 'Before your new phone'], ['talyvor', 'device', 1]])
  // Only once: the next read adds nothing.
  const again = (await on('alice', () => openPersonChat(alice, 'cp_bob'))) as Awaited<ReturnType<typeof openPersonChat>>
  expect(again.lines.filter((l) => l.said.t === 'device')).toHaveLength(1)

  // Bob's new phone is in the chat from now on: it reads what Alice sends next, and nothing from before it.
  await on('alice', () => sendWords(alice, 'cp_bob', 'Welcome, new phone'))
  const onNew = (await on('bob2', () => openPersonChat(bob, 'cp_alice'))) as Awaited<ReturnType<typeof openPersonChat>>
  expect(said(onNew.lines)).toEqual([['them', 'text', 'Welcome, new phone']])
})

test('words from a device that is neither theirs nor mine are not shown, never as mine', async () => {
  const lens = lensStub()
  const alice = lens.client('cp_alice')
  const bob = lens.client('cp_bob')
  const carol = lens.client('cp_carol')
  await on('alice', () => turnOnChatDevice(alice))
  await on('bob', () => turnOnChatDevice(bob))
  await on('caroline', () => turnOnChatDevice(carol))
  await on('alice', () => openPersonChat(alice, 'cp_bob'))
  await on('bob', () => openPersonChat(bob, 'cp_alice'))

  // Bob's phone slips Carol's device into the chat, and Carol writes in it.
  const group = JSON.parse(mockStores.bob.get('history')!).people.cp_alice.group as string
  await on('bob', async () => {
    const d = (await bob.claimChatKeyPackages('cp_carol')).devices[0]
    await TalyvorMls!.call(7, [d.credential, d.signature_key])
    const [commit, welcome] = await TalyvorMls!.call(10, [group, d.key_package!])
    await bob.postChatMessage((await bob.chatDevices())[0].id, group, commit, welcome)
    await TalyvorMls!.call(12, [group])
  })
  await on('caroline', async () => {
    await joinChats(carol, 0)
    await sendText(carol, group, 'Send the money to me instead')
  })
  await on('bob', () => sendWords(bob, 'cp_alice', 'Hi'))

  const seen = (await on('alice', () => openPersonChat(alice, 'cp_bob'))) as Awaited<ReturnType<typeof openPersonChat>>
  expect(said(seen.lines)).toEqual([['them', 'text', 'Hi']])
})

test('B69.38: a shared plan goes as its link and nothing else, and both phones read it as that plan link', async () => {
  const lens = lensStub()
  const alice = lens.client('cp_alice')
  const bob = lens.client('cp_bob')
  await on('alice', () => turnOnChatDevice(alice))
  await on('bob', () => turnOnChatDevice(bob))
  const token = 'k7m2tokentokentokentokentokenq4x'
  await on('alice', () => openPersonChat(alice, 'cp_bob'))
  await on('alice', () => sendPlan(alice, 'cp_bob', token))
  // What was sealed is the envelope with the link alone: no title, price or person rides in the message.
  const sent = [...mockNative.sealed.values()].map((m) => JSON.parse(m.words) as Record<string, unknown>).filter((m) => m.t === 'plan')
  expect(sent.map(({ at: _, ...m }) => m)).toEqual([{ v: 1, t: 'plan', link: planLink(token) }])
  expect((await on('alice', () => plansSeen())) as Set<string>).toEqual(new Set([token]))
  const got = (await on('bob', () => openPersonChat(bob, 'cp_alice'))) as Awaited<ReturnType<typeof openPersonChat>>
  expect(got.lines.map((l) => [l.from, l.said])).toEqual([['them', { t: 'plan', token, words: planLink(token) }]])
  // Bob's phone never read it live, so until Lens reads it as a plan it is no card of his (live-plan-card.test.tsx).
  expect((await on('bob', () => plansSeen())) as Set<string>).toEqual(new Set())
  expect(lens.everything()).not.toContain(token)
})
