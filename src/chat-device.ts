import type { BffClient } from '@talyvor/bff-client'
import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'

import TalyvorMls, { Op } from '../modules/talyvor-mls'
import { fromBase64url, phoneName, signWithThisPhone, toBase64url } from './keys'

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
  if (!challenge.first) throw new Error('Add this phone from a phone you already chat on.')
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
  for (const w of await client.chatWelcomes(await device(), after)) {
    last = w.id
    const joined = await native.call(Op.join, [w.welcome]).catch(() => null)
    if (joined) groups.push(joined[0])
  }
  return { groups, last }
}

/** One line of a chat as the phone opened it. */
export type ChatLine = { seq: number; kind: 'text'; sender: string; words: string } | { seq: number; kind: 'members'; epoch: number; removedMe: boolean }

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
  }
  return { lines, last, more: page.more }
}
