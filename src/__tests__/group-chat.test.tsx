import { BffError, type BffClient, type ChatDeviceRegistration } from '@talyvor/bff-client'
import { fireEvent, render, screen } from '@testing-library/react-native'

import GroupChatScreen from '../app/groups/[id]'
import { turnOnChatDevice } from '../chat-device'
import { GroupThread } from '../components/group-thread'
import { addToGroup, createGroup, type GroupView, memberWords, openGroupChat, sendGroupWords } from '../group-chat'

// B68.43 — a group between three simulated phones, through a delivery service played here as Lens does groups with admins
// (B68.37) and a group's member devices (B68.85). The MLS runs in modules/talyvor-mls (its own Rust tests): the stand-in
// keeps every plaintext inside the phone that sealed it, and like OpenMLS it joins a group only when it trusts every
// member. The name's seal is the real AES-256-GCM.

let mockGroupId = ''
let mockSessionClient: BffClient | null = null
jest.mock('expo-router', () => ({ router: { back: () => undefined, canGoBack: () => true, replace: () => undefined, push: () => undefined }, useLocalSearchParams: () => ({ id: mockGroupId }) }))
jest.mock('../session', () => ({ useSession: () => ({ client: mockSessionClient, peg: 0.1, signedIn: true }) }))
jest.mock('expo-audio', () => ({ createAudioPlayer: () => ({ play: () => undefined, remove: () => undefined }) }))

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

const mockNative = {
  devices: {} as Record<string, { identity: string; trusted: Set<string>; groups: Set<string> } | undefined>,
  members: new Map<string, Set<string>>(),
  sealed: new Map<string, { group: string; sender: string; words: string; to: Set<string> }>(),
  pending: new Map<string, string[]>(),
  /** B68.86 — asks to leave each phone read and has not seen committed, by phone and group; and the leaves pending. */
  asks: new Map<string, string[]>(),
  leaving: new Map<string, string[]>(),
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
        mockNative.devices[mockPhone] = { identity: `${mockPhone}-phone`, trusted: new Set(), groups: new Set() }
        return keysOf(`${mockPhone}-phone`)
      },
      erase: async () => void (mockNative.devices[mockPhone] = undefined),
      call: async (op: number, args: string[]): Promise<string[]> => {
        const d = me()
        switch (op) {
          case 5: return Array.from({ length: Buffer.from(args[0], 'base64url').readUInt32BE() }, (_, i) => b64(`kp:${d.identity}:${i}`))
          case 6: return [b64(`kp:${d.identity}:last`)]
          case 7: d.trusted.add(str(args[0]).slice(5)); return [b64(str(args[0]).slice(5))]
          case 9: { const g = b64(`group:${d.identity}:${mockNative.members.size}`); d.groups.add(g); mockNative.members.set(g, new Set([d.identity])); return [g] }
          case 10: {
            const joining = args.slice(1).map((kp) => str(kp).split(':')[1])
            if (joining.some((j) => !d.trusted.has(j))) throw new Error('the message was refused: unknown device')
            mockNative.pending.set(args[0], joining)
            return [b64(`commit:${args[0]}`), b64(`welcome:${args[0]}:${joining.join(',')}`)]
          }
          case 12: {
            for (const j of mockNative.pending.get(args[0]) ?? []) mockNative.members.get(args[0])!.add(j)
            for (const l of mockNative.leaving.get(args[0]) ?? []) mockNative.members.get(args[0])!.delete(l)
            mockNative.pending.delete(args[0])
            mockNative.leaving.delete(args[0])
            mockNative.asks.delete(`${d.identity}|${args[0]}`)
            return [b64('\0\0\0\0\0\0\0\x02')]
          }
          case 13: mockNative.pending.delete(args[0]); mockNative.leaving.delete(args[0]); return []
          case 14: {
            const [, group, to] = str(args[0]).split(':')
            if (!to.split(',').includes(d.identity)) throw new Error('the message was refused: welcome')
            // As OpenMLS here: a Welcome is joined only when every member's device is one this phone trusts.
            if ([...mockNative.members.get(group)!].some((m) => m !== d.identity && !d.trusted.has(m))) throw new Error('the message was refused: unknown device')
            d.groups.add(group)
            return [group]
          }
          case 15: {
            const token = b64(`ct${mockNative.sealed.size}`)
            mockNative.sealed.set(token, { group: args[0], sender: d.identity, words: str(args[1]), to: new Set(mockNative.members.get(args[0])) })
            return [token]
          }
          case 16: {
            const [what, group, ids] = str(args[0]).split(':')
            // B68.86 — a member's Remove of itself is kept until a Commit; a Commit takes every ask read before it.
            if (what === 'leave') {
              if (!d.groups.has(group)) throw new Error('this device is not in that group')
              if (ids === d.identity) return [b64('own')]
              mockNative.asks.set(`${d.identity}|${group}`, [...(mockNative.asks.get(`${d.identity}|${group}`) ?? []), ids])
              return [b64('leaving'), b64(ids)]
            }
            if (what === 'commit-leaves') {
              if (!d.groups.has(group)) throw new Error('this device is not in that group')
              mockNative.asks.delete(`${d.identity}|${group}`)
              return [b64('commit'), b64('\0\0\0\0\0\0\0\x02'), b64('\0'), b64(''), b64(''), b64(ids)]
            }
            if (str(args[0]).startsWith('commit:')) return [b64('commit'), b64('\0\0\0\0\0\0\0\x02'), b64('\0'), b64(''), b64(''), b64('')]
            const m = mockNative.sealed.get(args[0])
            if (!m || !d.groups.has(m.group) || !m.to.has(d.identity)) throw new Error('the message was refused: could not verify or decrypt')
            return m.sender === d.identity ? [b64('own')] : [b64('application'), b64(m.sender), b64(m.words)]
          }
          case 18: return [...(mockNative.members.get(args[0]) ?? [])].map(b64)
          case 27: return [b64(`leave:${args[0]}:${d.identity}`)]
          case 28: d.groups.delete(args[0]); return []
          case 29: {
            const asked = mockNative.asks.get(`${d.identity}|${args[0]}`)
            if (!asked?.length) throw new Error('the message was refused: nobody asked to leave')
            mockNative.leaving.set(args[0], asked)
            return [b64(`commit-leaves:${args[0]}:${asked.join(',')}`)]
          }
          default: throw new Error(`op ${op} is not played here`)
        }
      },
    },
  }
})

/** Lens's chat devices, delivery service and groups through the BFF: public keys, roles and ciphertext only. */
function lensStub(contacts: Record<string, string[]>) {
  const devices: { id: string; user: string; signature_key: string; credential: string; packages: string[] }[] = []
  const messages = new Map<string, { seq: number; message: string }[]>()
  const welcomes: { id: number; device: string; welcome: string; group: string }[] = []
  const roles = new Map<string, Map<string, 'admin' | 'member'>>()
  const profiles = new Map<string, string>()
  const events = new Map<string, { id: number; seq: number; kind: 'added' | 'left'; by: string; person: string; at: string }[]>()
  const got: string[] = []
  const leaves: [string, string][] = []
  const names: Record<string, string> = { cp_alice: 'Alice Moreau', cp_bob: 'Bob Lind', cp_carol: 'Carol Diaz' }
  const identityOf = (d: { credential: string }) => str(d.credential).slice(5)
  const userOf = (device: string) => devices.find((d) => d.id === device)!.user
  const peer = (d: (typeof devices)[number]) => ({ device_id: d.id, ciphersuite: 1, signature_key: d.signature_key, credential: d.credential })
  const client = (user: string) => {
    const may = (who: string) => who === user || contacts[user]?.includes(who) || contacts[who]?.includes(user)
    const member = (group: string) => {
      if (!roles.get(group)?.has(user)) throw new BffError(403, '/api/chat/groups', 'This device is not in that chat.')
    }
    return {
      chatDeviceChallenge: async () => ({ challenge: `ch-${devices.length}`, first: true, credential_ids: [], approving_devices: [] }),
      registerChatDevice: async (r: ChatDeviceRegistration) => {
        const d = { id: `cdev_${devices.length + 1}`, user, signature_key: r.signature_key, credential: r.credential, packages: [] as string[] }
        devices.push(d)
        return { device: { ...d, name: r.name, ciphersuite: 1, added_at: '', approved_with: 'device_key', key_packages_held: 0, has_last_resort: false }, version: devices.length }
      },
      chatDevices: async () => devices.filter((d) => d.user === user).map((d) => ({ ...d, key_packages_held: d.packages.length, has_last_resort: true })),
      uploadChatKeyPackages: async (id: string, kps: string[]) => void devices.find((x) => x.id === id)!.packages.push(...kps),
      chatPeopleDevices: async (who: string) => {
        if (!may(who)) throw new BffError(404, '/api/chat/people', 'Nobody by that id.')
        return { user_id: who, version: 1, devices: devices.filter((d) => d.user === who).map(peer) }
      },
      claimChatKeyPackages: async (who: string) => {
        if (!may(who)) throw new BffError(404, '/api/chat/people', 'Nobody by that id.')
        return { user_id: who, version: 1, devices: devices.filter((d) => d.user === who).map((d) => ({ ...peer(d), key_package: d.packages.shift() })) }
      },
      chatContacts: async () => ({ contacts: (contacts[user] ?? []).map((id) => ({ id, name: names[id], handle: id.slice(3), identity_checked: true })), asked: [], asking: [], blocked: [] }),
      createChatGroup: async (_: string, group: string) => {
        messages.set(group, [])
        roles.set(group, new Map([[user, 'admin']]))
        events.set(group, [])
        return { epoch: 0 }
      },
      setChatGroupProfile: async (_: string, group: string, name: string) => {
        if (roles.get(group)?.get(user) !== 'admin') throw new BffError(403, '/api/chat/groups', 'Only an admin of this chat can do that.')
        got.push(name)
        profiles.set(group, name)
        return { kept: true }
      },
      chatGroup: async (_: string, group: string) => {
        member(group)
        return { epoch: 1, name: profiles.get(group) ?? null, picture: null, people: [...roles.get(group)!].map(([person, role]) => ({ person, name: names[person], handle: person.slice(3), role, ...(person === user ? { you: true } : {}), since: '' })) }
      },
      chatGroupDevices: async (_: string, group: string) => {
        member(group)
        return devices.filter((d) => roles.get(group)!.has(d.user)).map((d) => ({ ...peer(d), person: d.user }))
      },
      chatGroupEvents: async (_: string, group: string, after: number) => (events.get(group) ?? []).filter((e) => e.id > after),
      postChatMessage: async (device: string, group: string, message: string, welcome?: string) => {
        got.push(JSON.stringify({ device, group, message, welcome }))
        const log = messages.get(group)!
        // B68.86 — any member's phone commits a member's own Remove; Lens keeps the first and records "left".
        const [what, , ids] = str(message).split(':')
        if (what === 'commit-leaves') {
          const leavers = devices.filter((d) => ids.split(',').includes(identityOf(d)))
          if (leavers.some((d) => !roles.get(group)!.has(d.user))) throw new BffError(409, '/api/chat/groups', 'Another change to this chat came first.')
          log.push({ seq: log.length + 1, message })
          leaves.push([group, userOf(device).slice(3)])
          for (const d of leavers) {
            roles.get(group)!.delete(d.user)
            events.get(group)!.push({ id: events.get(group)!.length + 1, seq: log.length, kind: 'left', by: d.user, person: d.user, at: new Date().toISOString() })
          }
          return { seq: log.length, epoch: 2 }
        }
        if (welcome) {
          // Only an admin's device commits adding another person (B68.37), read from the Commit's public part.
          const to = str(welcome).split(':')[2].split(',')
          const joining = devices.filter((d) => to.includes(identityOf(d)))
          if (roles.get(group)!.get(userOf(device)) !== 'admin' && joining.some((d) => d.user !== userOf(device)))
            throw new BffError(403, '/api/chat/groups', 'Only an admin of this chat can add or remove people, or change who is an admin.')
          log.push({ seq: log.length + 1, message })
          for (const d of joining) {
            if (!roles.get(group)!.has(d.user)) {
              roles.get(group)!.set(d.user, 'member')
              events.get(group)!.push({ id: events.get(group)!.length + 1, seq: log.length, kind: 'added', by: userOf(device), person: d.user, at: new Date().toISOString() })
            }
            welcomes.push({ id: welcomes.length + 1, device: d.id, welcome, group })
          }
          return { seq: log.length, epoch: 1 }
        }
        log.push({ seq: log.length + 1, message })
        return { seq: log.length, epoch: 1 }
      },
      chatMessages: async (_: string, group: string, after: number) => ({
        epoch: 1, more: false,
        messages: (messages.get(group) ?? []).filter((m) => m.seq > after).map((m) => ({ ...m, epoch: 1, kind: 'application' as const, sent_at: '' })),
      }),
      book: async () => ({ agents: [] }),
      capabilities: async () => ({ capabilities: [] }),
      chatWelcomes: async (device: string, after: number) => welcomes.filter((w) => w.device === device && w.id > after).map((w) => ({ id: w.id, welcome: w.welcome, sent_at: '', group_id: w.group })),
    } as unknown as BffClient
  }
  return { client, commits: () => leaves, everything: () => [...got, ...[...messages.values()].flat().map((m) => m.message)].join('\n') }
}

const on = async <T,>(phone: string, f: () => Promise<T>): Promise<T> => {
  mockPhone = phone
  return f()
}

const words = (g: GroupView) => g.lines.flatMap((l) => (l.said.t === 'text' ? [[l.from, l.by ? g.names[l.by] : 'me', l.said.words]] : []))

beforeEach(() => {
  mockPhone = 'alice'
  for (const k of Object.keys(mockStores)) delete mockStores[k]
  mockNative.devices = {}
  mockNative.members.clear()
  mockNative.sealed.clear()
  mockNative.asks.clear()
  mockNative.leaving.clear()
})

// Alice is Bob's and Carol's contact; Bob and Carol are not each other's.
const contacts = { cp_alice: ['cp_bob', 'cp_carol'] }

async function threePhones() {
  const lens = lensStub(contacts)
  const [alice, bob, carol] = [lens.client('cp_alice'), lens.client('cp_bob'), lens.client('cp_carol')]
  for (const [phone, client] of [['alice', alice], ['bob', bob], ['carol', carol]] as const) await on(phone, () => turnOnChatDevice(client))
  const group = await on('alice', () => createGroup(alice, 'Lisbon trip', ['cp_bob', 'cp_carol']))
  return { lens, alice, bob, carol, group }
}

test('a group of three exchanges messages, each under its sender’s name, and Lens holds neither the name nor the words', async () => {
  const { lens, alice, bob, carol, group } = await threePhones()
  await on('alice', () => sendGroupWords(alice, group, 'Who is booking the flat?'))

  // Bob joins from his Welcome (trusting Carol's phone through the group, though she isn't his contact) and answers.
  const atBob = await on('bob', () => openGroupChat(bob, group))
  expect(atBob.name).toBe('Lisbon trip')
  expect(words(atBob)).toEqual([['them', 'Alice Moreau', 'Who is booking the flat?']])
  await on('bob', () => sendGroupWords(bob, group, 'I can book it tonight.'))

  const atCarol = await on('carol', () => openGroupChat(carol, group))
  expect(atCarol.name).toBe('Lisbon trip')
  expect(words(atCarol)).toEqual([
    ['them', 'Alice Moreau', 'Who is booking the flat?'],
    ['them', 'Bob Lind', 'I can book it tonight.'],
  ])
  expect(atCarol.you).toMatchObject({ role: 'member' })
  await on('carol', () => sendGroupWords(carol, group, 'Thank you, Bob.'))

  const atAlice = await on('alice', () => openGroupChat(alice, group))
  expect(words(atAlice).map(([from, , w]) => [from, w])).toEqual([
    ['me', 'Who is booking the flat?'],
    ['them', 'I can book it tonight.'],
    ['them', 'Thank you, Bob.'],
  ])
  expect(atAlice.you).toMatchObject({ role: 'admin' })
  expect(atAlice.lines.filter((l) => l.said.t === 'member')).toHaveLength(2)

  const all = lens.everything()
  for (const secret of ['Lisbon trip', 'Who is booking', 'book it tonight', 'Thank you']) expect(all).not.toContain(secret)
})

test('a member can’t add someone: Lens refuses the Commit and the group stays as it was', async () => {
  const lens = lensStub({ cp_alice: ['cp_bob', 'cp_carol'], cp_bob: ['cp_dan'] })
  const [alice, bob, dan] = [lens.client('cp_alice'), lens.client('cp_bob'), lens.client('cp_dan')]
  for (const [phone, client] of [['alice', alice], ['bob', bob], ['dan', dan]] as const) await on(phone, () => turnOnChatDevice(client))
  const group = await on('alice', () => createGroup(alice, 'Lisbon trip', ['cp_bob']))
  await on('bob', () => openGroupChat(bob, group))

  await expect(on('bob', () => addToGroup(bob, group, ['cp_dan']))).rejects.toThrow('Only an admin of this chat can add or remove people')
  expect([...mockNative.members.get(group)!]).toEqual(['alice-phone', 'bob-phone'])
  expect(mockNative.pending.size).toBe(0)
  expect((await on('alice', () => openGroupChat(alice, group))).people.map((p) => p.person)).toEqual(['cp_alice', 'cp_bob'])
})

test('an agent’s bubble always carries its face, its name and the AI agent label', async () => {
  const agent = b64(JSON.stringify({ label: 'AI agent', agent: 'agt_juno', name: 'Juno', owner: 'cp_alice', owner_name: 'Alice Moreau' }))
  const g: GroupView = {
    group: 'g1',
    name: 'Lisbon trip',
    // Lens's list has not caught up with the agent yet: its own credential still labels it.
    people: [{ person: 'cp_alice', role: 'admin', since: '' }, { person: 'cp_bob', role: 'member', you: true, since: '' }],
    you: { person: 'cp_bob', role: 'member', you: true, since: '' },
    who: { [b64('alice-phone')]: { person: 'cp_alice' } },
    names: { cp_alice: 'Alice Moreau', [b64('alice-phone')]: 'Alice Moreau' },
    unread: 0,
    lines: [
      { key: 's1', at: new Date().toISOString(), from: 'them', by: b64('alice-phone'), said: { t: 'text', words: 'Juno, find us a flat.' } },
      { key: 's2', at: new Date().toISOString(), from: 'them', by: agent, said: { t: 'text', words: 'Lisbon Stay, 3 nights, €412.00.' } },
    ],
  }
  await render(<GroupThread g={g} />)
  const bubble = screen.getByTestId('gchat-bubble-agent')
  expect(bubble).toHaveTextContent(/Juno.*AI agent.*Lisbon Stay/)
  expect(screen.getByLabelText('Juno agent')).toBeTruthy()
  expect(screen.getByTestId('gchat-bubble-person')).toHaveTextContent(/Alice.*find us a flat/)
  expect(screen.queryAllByTestId('chat-label-agent')).toHaveLength(1)
})

test('a member’s message can’t give the group another key or name: only an admin’s can', async () => {
  const { bob, carol, group } = await threePhones()
  await on('bob', () => openGroupChat(bob, group))
  // Bob, a member, sends what an admin's phone sends after an add, with a key and a name of his own.
  await on('bob', async () => {
    const { default: native } = jest.requireMock('../../modules/talyvor-mls') as { default: { call: (op: number, a: string[]) => Promise<string[]> } }
    const [message] = await native.call(15, [group, b64(JSON.stringify({ v: 1, t: 'group', key: 'B'.repeat(43), name: 'Bob’s group' }))])
    await bob.postChatMessage('cdev_2', group, message)
  })
  expect((await on('carol', () => openGroupChat(carol, group))).name).toBe('Lisbon trip')
})

test('anyone leaves from the People sheet: the next phone to read commits it once, Lens records “left”, and the leaver’s phone keeps only “You left”', async () => {
  const { lens, alice, bob, carol, group } = await threePhones()
  await on('bob', () => openGroupChat(bob, group))
  await on('carol', () => openGroupChat(carol, group))
  await on('carol', () => sendGroupWords(carol, group, 'See you in Lisbon.'))

  // Carol, a member, leaves from the People sheet.
  mockPhone = 'carol'
  mockSessionClient = carol
  mockGroupId = group
  const shown = await render(<GroupChatScreen />)
  await fireEvent.press(await screen.findByRole('button', { name: /People in this group/ }))
  await fireEvent.press(screen.getByRole('button', { name: 'Leave the group' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Leave' }))
  expect(await screen.findByText(/^You left · /)).toBeTruthy()
  expect(screen.getByText('You are not in this group any more.')).toBeTruthy()
  shown.unmount()
  // Her phone forgot the group and its words.
  expect(mockNative.devices.carol!.groups.has(group)).toBe(false)
  expect(mockStores.carol.get('history')).not.toContain('See you in Lisbon')
  expect((await on('carol', () => openGroupChat(carol, group))).lines).toHaveLength(1)

  // Bob's phone reads her ask first and commits it; Lens records that she left.
  const atBob = await on('bob', () => openGroupChat(bob, group))
  const left = atBob.lines.flatMap((l) => (l.said.t === 'member' && l.said.event.kind === 'left' ? [l.said.event] : []))
  expect(left).toHaveLength(1)
  expect(memberWords(left[0]!, atBob.names, 'cp_bob')).toBe('Carol Diaz left')
  expect([...mockNative.members.get(group)!]).toEqual(['alice-phone', 'bob-phone'])

  // Alice's phone reads the ask and Bob's Commit after it: it is committed once, and she can't read Carol any more.
  const atAlice = await on('alice', () => openGroupChat(alice, group))
  expect(lens.commits()).toEqual([[group, 'bob']])
  expect(atAlice.people.map((p) => p.person)).toEqual(['cp_alice', 'cp_bob'])
})
