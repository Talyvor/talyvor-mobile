import { BffError, type BffClient, type ChatDevice, type ChatGroupAgent } from '@talyvor/bff-client'
import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'

import TalyvorMls, { Op } from '../modules/talyvor-mls'
import { chatEpochMoved } from './call-keys'
import { eraseChatStore } from './chat-store'
import { biometricName, checkItsYou, fromBase64url, keyGoneText, phoneName, signWithThisPhone, toBase64url } from './keys'

// B68.28 — this phone's Talyvor Chat device (modules/talyvor-mls), registered with Lens (B68.21) through the BFF and
// talking to its delivery service (B68.22). Keys and groups stay in the native module, sealed by the phone's key store;
// here are only public keys, ciphertext, and the words of a message once the phone opened it. Nothing here logs.

/** The Lens id of this phone's chat device. Not a secret: the keys are in the native module. */
const CHAT_DEVICE = 'talyvor.chat-device'
/** RFC 9420 suite 1, MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519: native/mls's only one. */
const CIPHERSUITE = 1
/** One-time key packages Lens is given at a time, and how few it may hold before the phone gives more. */
const KEY_PACKAGES = 20
const KEY_PACKAGES_LOW = 10

/** What the phone's key prompt says when it approves this phone for encrypted chats. */
export const chatDeviceReason = 'Turn on encrypted chats on this phone'

const utf8 = (s: string) => toBase64url(new TextEncoder().encode(s))
const text = (b: string) => new TextDecoder().decode(fromBase64url(b))
const epochOf = (b: string) => Number(new DataView(fromBase64url(b).buffer).getBigUint64(0))
const u32 = (n: number) => toBase64url(new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]))

function mls() {
  if (!TalyvorMls) throw new Error('Encrypted chats need the Talyvor app on a phone.')
  return TalyvorMls
}

/** B50.74 — this phone's chat device signs Lens's session challenge as deviceId (Lens B50.73) with its own key, which
 * never leaves the native module: the BFF client opens each device session with it (createBffClient's signChatSession). */
export async function signChatDeviceSession(challenge: string, deviceId: string): Promise<string> {
  const [signature] = await mls().call(Op.signSession, [utf8(challenge), utf8(deviceId)])
  return signature
}

/** The Lens id of this phone's chat device, or null while it has none. */
export const thisChatDevice = () => SecureStore.getItemAsync(CHAT_DEVICE)

async function device(): Promise<string> {
  const id = await thisChatDevice()
  if (!id) throw new Error('Encrypted chats are not on for this phone yet.')
  return id
}

/** Gives Lens more one-time key packages when it holds few, and the last-resort one when it has none. */
async function keepKeyPackages(client: BffClient, id: string) {
  const mine = (await client.chatDevices()).find((d) => d.id === id)
  if (!mine) return
  const packages = mine.key_packages_held < KEY_PACKAGES_LOW ? await mls().call(Op.keyPackages, [u32(KEY_PACKAGES - mine.key_packages_held)]) : []
  if (!mine.has_last_resort) packages.push(...(await mls().call(Op.lastResortKeyPackage, [])))
  if (packages.length) await client.uploadChatKeyPackages(id, packages)
}

/** Makes this phone's chat device (its keys in the phone's key store), has the person approve it with the phone's key,
 * registers it with Lens and gives Lens its key packages. Answers the device's Lens id. A phone whose device the person
 * already registered elsewhere is added from that one (B68.29). */
export async function turnOnChatDevice(client: BffClient): Promise<string> {
  const native = mls()
  const known = await thisChatDevice()
  let keys = await native.open()
  if (known && keys) {
    await keepKeyPackages(client, known)
    return known
  }
  // The phone kept the id but not the keys (the app was put on again): that device can't read anything, so it goes.
  if (known) {
    await client.revokeChatDevice(known)
    await SecureStore.deleteItemAsync(CHAT_DEVICE)
  }
  keys ??= await native.create(toBase64url(Crypto.getRandomBytes(16)))
  const challenge = await client.chatDeviceChallenge(keys.signatureKey)
  if (!challenge.first) throw new AddFromAnotherPhone({ challenge: challenge.challenge, signatureKey: keys.signatureKey, credential: keys.credential, name: phoneName })
  const assertion = await signWithThisPhone(client, challenge.challenge, chatDeviceReason)
  const { device: registered } = await client.registerChatDevice({
    name: phoneName,
    ciphersuite: CIPHERSUITE,
    signature_key: keys.signatureKey,
    credential: keys.credential,
    challenge: challenge.challenge,
    assertion,
  })
  await SecureStore.setItemAsync(CHAT_DEVICE, registered.id)
  await keepKeyPackages(client, registered.id)
  return registered.id
}

/** B68.29 — what a phone the person already chats on scans to add this one: Lens's challenge for this phone's key, and
 * this phone's public keys. Nothing in it is secret: only a device of the same person can approve it. */
export type AddCode = { challenge: string; signatureKey: string; credential: string; name: string }

const ADD_CODE = 'talyvor-chat-add-v1:'

/** The person already chats on another phone, so this one is added from there: show code for it to scan. */
export class AddFromAnotherPhone extends Error {
  constructor(readonly code: AddCode) {
    super('Add this phone from a phone you already chat on.')
  }
}

/** The text of the QR code the new phone shows. */
export const addCodeText = (c: AddCode) => ADD_CODE + utf8(JSON.stringify({ c: c.challenge, k: c.signatureKey, r: c.credential, n: c.name }))

/** A scanned code, or null when it is not a Talyvor phone's code to add. */
export function readAddCode(scanned: string): AddCode | null {
  if (!scanned.startsWith(ADD_CODE)) return null
  try {
    const o = JSON.parse(text(scanned.slice(ADD_CODE.length))) as Record<string, unknown>
    const b64url = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(v)
    if (!b64url(o.c) || !b64url(o.k) || !b64url(o.r) || typeof o.n !== 'string' || o.n.length > 64) return null
    return { challenge: o.c as string, signatureKey: o.k as string, credential: o.r as string, name: o.n }
  } catch {
    return null
  }
}

/** What the phone's key prompt says when it approves another phone for the person's chats. */
export const approvePhoneReason = 'Link a phone to your chats'

/** B68.29 — on a phone the person chats on: Face ID (or a fingerprint), then this device signs the scanned phone's key
 * over Lens's challenge, and Lens adds it. A failed or cancelled check signs nothing and adds nothing. */
export async function approveNewPhone(client: BffClient, code: AddCode): Promise<ChatDevice> {
  const id = await device()
  const check = await checkItsYou(approvePhoneReason)
  if (check === 'off') throw new Error(`Turn on Approve with ${biometricName} on this phone first. Nothing changed.`)
  if (check === 'gone') throw new Error(keyGoneText)
  if (check !== 'ok') throw new Error('Not linked. Nothing changed.')
  const [signature] = await mls().call(Op.approveDevice, [code.challenge, code.signatureKey])
  const { device: added } = await client.registerChatDevice({
    name: code.name,
    ciphersuite: CIPHERSUITE,
    signature_key: code.signatureKey,
    credential: code.credential,
    challenge: code.challenge,
    approval: { device_id: id, signature },
  })
  return added
}

/** B68.29 — on the new phone, once it shows its code: waits for a phone the person chats on to add it, then keeps its
 * Lens id and gives Lens its key packages. Answers the id, or null once live() is false or the wait ran out. */
export async function waitToBeAdded(client: BffClient, code: AddCode, live: () => boolean = () => true, everyMs = 2000, forMs = 10 * 60_000): Promise<string | null> {
  for (const end = Date.now() + forMs; live() && Date.now() < end; await new Promise((r) => setTimeout(r, everyMs))) {
    const mine = (await client.chatDevices()).find((d) => d.signature_key === code.signatureKey && !d.revoked_at)
    if (mine) {
      await SecureStore.setItemAsync(CHAT_DEVICE, mine.id)
      await keepKeyPackages(client, mine.id)
      return mine.id
    }
  }
  return null
}

/** B68.29 — removes one of the person's chat devices at once: Lens stops delivering to it and no chat adds it again.
 * Removing this phone's own forgets its keys here too. */
export async function removeChatDevice(client: BffClient, id: string) {
  await client.revokeChatDevice(id)
  if (id === (await thisChatDevice())) {
    await mls().erase()
    await SecureStore.deleteItemAsync(CHAT_DEVICE)
    await SecureStore.deleteItemAsync(BACKUP_VERSION)
    await eraseChatStore()
  }
}

/** The version of the backup this phone last wrote or read, for Lens's check that no other phone wrote since. */
const BACKUP_VERSION = 'talyvor.chat-backup-version'
/** Crockford's base32: no I, L, O or U, so a written code reads back the same. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export const wrongRecoveryCode = 'That recovery code doesn’t open your backup. Nothing was restored.'

/** A new recovery code: 160 random bits as 32 characters, in eight groups of four. */
export function newRecoveryCode(): string {
  let bits = 0
  let n = 0
  let out = ''
  for (const b of Crypto.getRandomBytes(20)) {
    n = (n << 8) | b
    bits += 8
    for (; bits >= 5; bits -= 5) out += CROCKFORD[(n >>> (bits - 5)) & 31]
    n &= (1 << bits) - 1
  }
  return out.match(/.{4}/g)!.join('-')
}

/** A typed recovery code as the phone seals with it, or null when it can't be one: case, spaces and dashes don't count,
 * and O, I and L read as 0, 1 and 1. */
export function normalRecoveryCode(typed: string): string | null {
  const code = typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return code.length === 32 && [...code].every((c) => CROCKFORD.includes(c)) ? code : null
}

/** B68.29 — turns the backup on with a new recovery code: the phone keeps it with its chat keys and seals the first
 * backup under it. Answers the code, which the person writes down: it is shown once and Talyvor never has it. */
export async function turnOnBackup(client: BffClient, history: Uint8Array = new Uint8Array()): Promise<string> {
  await device()
  const code = newRecoveryCode()
  await mls().call(Op.setBackupSecret, [utf8(normalRecoveryCode(code)!)])
  await backUpChats(client, history)
  return code
}

/** B68.29 — seals history on the phone under the recovery code and gives Lens the sealed bytes (B68.25). When another of
 * the person's phones backed up since, this phone's backup is written over it. */
export async function backUpChats(client: BffClient, history: Uint8Array) {
  const id = await device()
  const [sealed] = await mls().call(Op.sealBackup, [toBase64url(history)])
  const put = (base: number) => client.putChatBackup(id, base, fromBase64url(sealed) as Uint8Array<ArrayBuffer>)
  let written: { version: number }
  try {
    written = await put(Number((await SecureStore.getItemAsync(BACKUP_VERSION)) ?? 0))
  } catch (err) {
    if (!(err instanceof BffError && err.status === 409)) throw err
    written = await put((await client.chatBackup(id)).version)
  }
  await SecureStore.setItemAsync(BACKUP_VERSION, String(written.version))
}

/** B68.29 — on a phone the person has approved: opens their backup with the recovery code they wrote down, and from
 * then on backs up under it. A wrong code restores nothing. Answers the history. */
export async function restoreChats(client: BffClient, typed: string): Promise<Uint8Array> {
  const code = normalRecoveryCode(typed)
  if (!code) throw new Error(wrongRecoveryCode)
  const backup = await client.chatBackup(await device())
  const opened = await mls()
    .call(Op.openBackup, [utf8(code), toBase64url(backup.sealed)])
    .catch(() => null)
  if (!opened) throw new Error(wrongRecoveryCode)
  await SecureStore.setItemAsync(BACKUP_VERSION, String(backup.version))
  return fromBase64url(opened[0])
}

/** Trusts the devices Lens lists for the person userId, so their phones may join this phone's chats and it theirs. */
export async function trustPerson(client: BffClient, userId: string) {
  for (const d of (await client.chatPeopleDevices(userId)).devices) await mls().call(Op.trust, [d.credential, d.signature_key])
}

/** A new encrypted chat with the person userId's devices, one key package each. Answers the chat's group id. */
export async function startChat(client: BffClient, userId: string): Promise<string> {
  const native = mls()
  const id = await device()
  const packages: string[] = []
  for (const d of (await client.claimChatKeyPackages(userId)).devices) {
    if (d.device_id === id || !d.key_package) continue
    await native.call(Op.trust, [d.credential, d.signature_key])
    packages.push(d.key_package)
  }
  if (!packages.length) throw new Error('They have no phone to chat on yet.')
  const [group] = await native.call(Op.createGroup, [])
  await client.createChatGroup(id, group)
  const [commit, welcome] = await native.call(Op.addMembers, [group, ...packages])
  try {
    await client.postChatMessage(id, group, commit, welcome)
  } catch (err) {
    // Lens refused it (another Commit won the epoch, or it never arrived): the chat stays as it was.
    await native.call(Op.discardPendingCommit, [group])
    throw err
  }
  await native.call(Op.mergePendingCommit, [group])
  return group
}

/** Encrypts words on the phone and gives Lens the ciphertext. Answers its place in the chat. */
export async function sendText(client: BffClient, group: string, words: string): Promise<number> {
  const id = await device()
  const [message] = await mls().call(Op.encrypt, [group, utf8(words)])
  return (await client.postChatMessage(id, group, message)).seq
}

/** Joins the chats whose invitations wait for this phone after the invitation after. Answers their group ids and the
 * last invitation read. An invitation from a device this phone does not trust is left unread. */
export async function joinChats(client: BffClient, after: number): Promise<{ groups: string[]; last: number }> {
  const native = mls()
  const groups: string[] = []
  let last = after
  const me = await device()
  for (const w of await client.chatWelcomes(me, after)) {
    last = w.id
    // B68.43 — a group's Welcome names its chat (Lens B68.85): its member devices are trusted first, since a phone
    // joins only when it knows every member. One that can't be read now leaves the Welcome to be tried as it is.
    if (w.group_id) await trustGroupDevices(client, me, w.group_id).catch(() => undefined)
    const joined = await native.call(Op.join, [w.welcome]).catch(() => null)
    if (joined) groups.push(joined[0])
  }
  return { groups, last }
}

/** B68.43 — trusts the live member devices of the chat group as Lens lists them for its members (B68.85). Answers who
 * each identity is: a person by their chat profile's id, or an agent. */
export async function trustGroupDevices(client: BffClient, me: string, group: string): Promise<Map<string, { person: string | null; agent?: ChatGroupAgent }>> {
  const who = new Map<string, { person: string | null; agent?: ChatGroupAgent }>()
  for (const d of await client.chatGroupDevices(me, group)) {
    const [identity] = await mls().call(Op.trust, [d.credential, d.signature_key])
    who.set(identity, { person: d.person, ...(d.agent ? { agent: d.agent } : {}) })
  }
  return who
}

/** One line of a chat as the phone opened it. */
/** `leaving`: B68.86, a member's phone asked to leave; this phone commits it (group-chat.ts) unless a Commit comes first. */
export type ChatLine =
  | { seq: number; kind: 'text'; sender: string; words: string }
  | { seq: number; kind: 'members'; epoch: number; removedMe: boolean }
  | { seq: number; kind: 'leaving'; sender: string }

/** The chat's messages after the sequence number after, opened on the phone. A message the phone refuses (replayed,
 * altered, or from outside the chat) and this phone's own are left out. */
export async function readChat(client: BffClient, group: string, after: number): Promise<{ lines: ChatLine[]; last: number; more: boolean }> {
  const native = mls()
  const page = await client.chatMessages(await device(), group, after)
  const lines: ChatLine[] = []
  let last = after
  for (const m of page.messages ?? []) {
    last = m.seq
    const out = await native.call(Op.receive, [m.message]).catch(() => null)
    if (!out) continue
    const kind = text(out[0])
    if (kind === 'application') lines.push({ seq: m.seq, kind: 'text', sender: out[1], words: text(out[2]) })
    if (kind === 'commit') lines.push({ seq: m.seq, kind: 'members', epoch: epochOf(out[1]), removedMe: fromBase64url(out[2])[0] === 1 })
    if (kind === 'commit' || kind === 'own_commit') chatEpochMoved(group)
    if (kind === 'leaving') lines.push({ seq: m.seq, kind: 'leaving', sender: out[1] })
  }
  return { lines, last, more: page.more }
}
