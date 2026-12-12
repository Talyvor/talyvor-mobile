import type { BffClient, ChatDevice, ChatDeviceRegistration } from '@talyvor/bff-client'
import { BffError } from '@talyvor/bff-client'

import {
  AddFromAnotherPhone,
  addCodeText,
  approveNewPhone,
  backUpChats,
  normalRecoveryCode,
  readAddCode,
  removeChatDevice,
  restoreChats,
  thisChatDevice,
  turnOnBackup,
  turnOnChatDevice,
  waitToBeAdded,
  wrongRecoveryCode,
  type AddCode,
} from '../chat-device'

// B68.29 — a second phone, added only with the approval of one the person already chats on, removed at once, and the
// backup sealed under a recovery code. Lens is played as B68.21 and B68.25 are: a later device needs a live device's
// signature over the challenge and its key, and the backup is opaque bytes over a version. The sealing itself is
// native/mls's (its Rust tests prove a wrong code opens nothing); here a stand-in keeps the code inside the module.

let mockPhone = 'old'
const mockStores: Record<string, Map<string, string>> = { old: new Map(), new: new Map() }
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStores[mockPhone].get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStores[mockPhone].set(k, v),
  deleteItemAsync: async (k: string) => void mockStores[mockPhone].delete(k),
}))
jest.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + mockPhone.charCodeAt(0)) & 255) }))
const mockCheck = { answer: 'ok' as 'ok' | 'off' | 'gone' | 'cancelled', asked: 0 }
jest.mock('../keys', () => ({
  ...jest.requireActual('../keys'),
  signWithThisPhone: async (_: unknown, challenge: string) => ({ device_id: 'dk_phone', challenge, signature: 'phone-key' }),
  checkItsYou: async () => {
    mockCheck.asked++
    return mockCheck.answer
  },
}))

const b64 = (s: string) => Buffer.from(s).toString('base64url')
const str = (b: string) => Buffer.from(b, 'base64url').toString()

/** Each phone's module: its keys and recovery code never leave it; a sealed backup is opaque to everyone else. */
const mockNative: Record<string, { identity: string; secret?: string } | undefined> = {}
jest.mock('../../modules/talyvor-mls', () => {
  const keysOf = (identity: string) => ({ identity, signatureKey: b64(`sig:${identity}`), credential: b64(`cred:${identity}`) })
  const me = () => mockNative[mockPhone] ?? (() => { throw new Error('this phone has no chat device yet') })()
  return {
    __esModule: true,
    Op: jest.requireActual('../../modules/talyvor-mls').Op,
    default: {
      open: async () => (mockNative[mockPhone] ? keysOf(mockNative[mockPhone]!.identity) : null),
      create: async (identity: string) => keysOf((mockNative[mockPhone] = { identity }).identity),
      erase: async () => void (mockNative[mockPhone] = undefined),
      call: async (op: number, args: string[]): Promise<string[]> => {
        const d = me()
        switch (op) {
          case 5: return [b64(`kp:${d.identity}`)]
          case 6: return [b64(`kp:${d.identity}:last`)]
          case 20: return [b64(`signed-by:${keysOf(d.identity).signatureKey}:${args[0]}:${args[1]}`)]
          case 21: d.secret = str(args[0]); return []
          case 22: {
            if (!d.secret) throw new Error('the message was refused: no recovery code on this device')
            return [b64(`sealed:${Buffer.from(d.secret).toString('hex')}:${args[0]}`)]
          }
          case 23: {
            const [, under, history] = str(args[1]).split(':')
            if (under !== Buffer.from(str(args[0])).toString('hex')) throw new Error('the message was refused: the backup did not open')
            d.secret = str(args[0])
            return [history]
          }
          default: throw new Error(`op ${op} is not played here`)
        }
      },
    },
  }
})

/** Lens's chat devices (B68.21) and backup store (B68.25) for one person, through the BFF. */
function lensStub() {
  const devices: (ChatDevice & { packages: string[] })[] = []
  let backup: { version: number; sealed: Uint8Array } | null = null
  const live = () => devices.filter((d) => !d.revoked_at)
  const client = {
    chatDeviceChallenge: async (signature_key: string) => ({ challenge: `ch-for-${signature_key}`, first: live().length === 0, credential_ids: [], approving_devices: live().map((d) => d.id) }),
    registerChatDevice: async (r: ChatDeviceRegistration) => {
      if (r.challenge !== `ch-for-${r.signature_key}`) throw new BffError(403, '/api/chat/devices', 'That challenge was not for this device.')
      if (live().length === 0 ? !r.assertion : live().every((d) => r.approval?.device_id !== d.id || str(r.approval.signature) !== `signed-by:${d.signature_key}:${r.challenge}:${r.signature_key}`))
        throw new BffError(403, '/api/chat/devices', 'A new chat device is approved with a signature by one of your devices.')
      const d = { id: `cdev_${devices.length + 1}`, name: r.name, ciphersuite: r.ciphersuite, signature_key: r.signature_key, credential: r.credential,
        added_at: '2026-12-12T10:00:00Z', approved_with: r.approval ? 'chat_device' : 'device_key', key_packages_held: 0, has_last_resort: false, packages: [] as string[] }
      devices.push(d)
      return { device: d, version: devices.length }
    },
    chatDevices: async () => devices.map((d) => ({ ...d, key_packages_held: d.packages.length })),
    revokeChatDevice: async (id: string) => {
      devices.find((d) => d.id === id)!.revoked_at = 'now'
      return { version: devices.length }
    },
    uploadChatKeyPackages: async (id: string, kps: string[]) => ({ held: devices.find((d) => d.id === id)!.packages.push(...kps) }),
    putChatBackup: async (id: string, base: number, sealed: Uint8Array) => {
      if (!live().some((d) => d.id === id)) throw new BffError(403, '/api/chat/backup', 'Not one of your devices.')
      if (base !== (backup?.version ?? 0)) throw new BffError(409, '/api/chat/backup', 'Another device wrote first.')
      backup = { version: base + 1, sealed }
      return { version: backup.version }
    },
    chatBackup: async (id: string) => {
      if (!live().some((d) => d.id === id)) throw new BffError(403, '/api/chat/backup', 'Not one of your devices.')
      if (!backup) throw new BffError(404, '/api/chat/backup', 'No backup.')
      return backup
    },
  }
  return { client: client as unknown as BffClient, raw: client, devices, backup: () => backup }
}

const on = (phone: string) => (mockPhone = phone)
const fast = { live: () => true, every: 1, for: 50 }

beforeEach(() => {
  for (const k of Object.keys(mockNative)) mockNative[k] = undefined
  mockStores.old.clear()
  mockStores.new.clear()
  mockCheck.answer = 'ok'
  mockCheck.asked = 0
})

/** The person's first phone, on with the phone's key, and a second one showing its code. */
async function twoPhones() {
  const lens = lensStub()
  on('old')
  const oldId = await turnOnChatDevice(lens.client)
  on('new')
  const shown = await turnOnChatDevice(lens.client).catch((err: unknown) => err)
  expect(shown).toBeInstanceOf(AddFromAnotherPhone)
  return { lens, oldId, code: (shown as AddFromAnotherPhone).code }
}

test('a second phone is added only with the approval of a phone the person already chats on', async () => {
  const { lens, oldId, code } = await twoPhones()

  // The new phone alone can't add itself: it shows a code and waits, and nothing is added.
  expect(await waitToBeAdded(lens.client, code, fast.live, fast.every, fast.for)).toBeNull()
  expect(lens.devices.filter((d) => !d.revoked_at)).toHaveLength(1)
  // Nor with a forged approval: Lens checks the signature of a live device over the challenge and the new key.
  await expect(lens.raw.registerChatDevice({ name: 'iPhone', ciphersuite: 1, signature_key: code.signatureKey, credential: code.credential, challenge: code.challenge,
    approval: { device_id: oldId, signature: b64('anything') } })).rejects.toMatchObject({ status: 403 })

  // The old phone scans the code. A cancelled Face ID signs nothing and adds nothing.
  on('old')
  const scanned = readAddCode(addCodeText(code)) as AddCode
  expect(scanned).toEqual(code)
  expect(readAddCode('https://example.com/not-a-code')).toBeNull()
  mockCheck.answer = 'cancelled'
  await expect(approveNewPhone(lens.client, scanned)).rejects.toThrow('Not linked. Nothing changed.')
  expect(lens.devices).toHaveLength(1)

  // With Face ID, the old phone's chat key approves it, and the new phone finds itself on and gives its key packages.
  mockCheck.answer = 'ok'
  const added = await approveNewPhone(lens.client, scanned)
  expect(mockCheck.asked).toBe(2)
  expect(added).toMatchObject({ approved_with: 'chat_device', signature_key: code.signatureKey })
  on('new')
  expect(await waitToBeAdded(lens.client, code, fast.live, fast.every, fast.for)).toBe(added.id)
  expect(await thisChatDevice()).toBe(added.id)
  expect(lens.devices.find((d) => d.id === added.id)!.packages.length).toBeGreaterThan(0)
})

test('a removed phone is removed at once, and removing this phone forgets its keys here', async () => {
  const { lens, oldId, code } = await twoPhones()
  on('old')
  const added = await approveNewPhone(lens.client, code)

  await removeChatDevice(lens.client, added.id)
  expect((await lens.raw.chatDevices()).find((d: ChatDevice) => d.id === added.id)!.revoked_at).toBeTruthy()
  expect(await thisChatDevice()).toBe(oldId)

  await removeChatDevice(lens.client, oldId)
  expect(await thisChatDevice()).toBeNull()
  expect(mockNative.old).toBeUndefined()
})

test('the backup restores with the recovery code on an approved phone, and a wrong code restores nothing', async () => {
  const { lens, code } = await twoPhones()
  on('old')
  const recovery = await turnOnBackup(lens.client)
  expect(recovery).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/)
  await backUpChats(lens.client, new TextEncoder().encode('Lunch at one?'))
  expect(lens.backup()!.version).toBe(2)

  // Not before the new phone is approved: it has no device to read the backup with.
  on('new')
  await expect(restoreChats(lens.client, recovery)).rejects.toThrow('not on for this phone')
  on('old')
  await approveNewPhone(lens.client, code)
  on('new')
  await waitToBeAdded(lens.client, code, fast.live, fast.every, fast.for)

  // A wrong code, or one that can't be a code, restores nothing and leaves this phone without a code to back up with.
  const wrong = recovery.slice(0, -1) + (recovery.endsWith('0') ? '1' : '0')
  await expect(restoreChats(lens.client, wrong)).rejects.toThrow(wrongRecoveryCode)
  await expect(restoreChats(lens.client, 'not a code')).rejects.toThrow(wrongRecoveryCode)
  expect(mockNative.new!.secret).toBeUndefined()
  await expect(backUpChats(lens.client, new Uint8Array())).rejects.toThrow('no recovery code')

  // The code as written down, in any case and with spaces, restores the history; this phone then backs up under it.
  const history = await restoreChats(lens.client, recovery.toLowerCase().replace(/-/g, ' '))
  expect(new TextDecoder().decode(history)).toBe('Lunch at one?')
  expect(mockNative.new!.secret).toBe(normalRecoveryCode(recovery))
  await backUpChats(lens.client, new TextEncoder().encode('and more'))
  expect(lens.backup()!.version).toBe(3)

  // The old phone, a version behind, still backs up: Lens's 409 makes it write over the newer one.
  on('old')
  await backUpChats(lens.client, new TextEncoder().encode('from the old phone'))
  expect(lens.backup()!.version).toBe(4)
})
