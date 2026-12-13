import { BffError, type BffClient, type ChatPerson, type ChatProfile } from '@talyvor/bff-client'
import { CryptoDigestAlgorithm, digest } from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'

import TalyvorMls, { Op } from '../modules/talyvor-mls'
import { thisChatDevice } from './chat-device'
import { fromBase64url, toBase64url } from './keys'

// B68.32 — my code and the scanner (CHAT-DESIGN.md section 8, screen 7). A person's code holds their handle and the
// fingerprint of their chat devices' keys as Lens lists them, signed by this phone's chat device (native/mls, Op.signCode).
// Scanning it finds the person by handle and compares the fingerprint with the keys Lens gives for them: a match whose
// signature is one of those devices' marks their keys as checked on this phone, and a mismatch says so and keeps nothing.
// A scan never acts on its own: asking them to chat or opening the chat waits for a press. Nothing here logs.

const CODE = 'talyvor-chat-code-v1:'
const HANDLE = /^[A-Za-z0-9._]{1,30}$/
const FINGERPRINT = /^[A-Za-z0-9_-]{43}$/
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/
const PERSON = /^[A-Za-z0-9_.-]{1,100}$/

/** What a person's code holds. */
export type PersonCode = { handle: string; fingerprint: string; signature: string }

/** What a scan found: their keys checked, keys that don't match, someone to check once they are a contact, or nobody. */
export type Scanned =
  | { kind: 'match'; person: ChatPerson }
  | { kind: 'mismatch'; person: ChatPerson }
  | { kind: 'later'; person: ChatPerson }
  | { kind: 'nobody' }

export const mismatchText = (name: string) =>
  `This code doesn’t match the keys Talyvor has for ${name}. Nothing was sent. Check with them in person before you chat.`

const utf8 = (s: string) => toBase64url(new TextEncoder().encode(s))

function mls() {
  if (!TalyvorMls) throw new Error('Encrypted chats need the Talyvor app on a phone.')
  return TalyvorMls
}

/** True once this phone's chat device is registered: it signs my code and checks theirs. */
export const chatsOn = async () => (await thisChatDevice()) != null

/** The text of a person's QR code. */
export const personCodeText = (c: PersonCode) => `${CODE}${c.handle}:${c.fingerprint}:${c.signature}`

/** A scanned code, or null when it is not a person's Talyvor code. */
export function readPersonCode(scanned: string): PersonCode | null {
  if (!scanned.startsWith(CODE)) return null
  const [handle, fingerprint, signature, ...rest] = scanned.slice(CODE.length).split(':')
  if (rest.length || !HANDLE.test(handle ?? '') || !FINGERPRINT.test(fingerprint ?? '') || !SIGNATURE.test(signature ?? '')) return null
  return { handle, fingerprint, signature }
}

/** The fingerprint of a person's device keys: SHA-256 over their Ed25519 keys, sorted, base64url. */
export async function keysFingerprint(signatureKeys: string[]): Promise<string> {
  const text = ['talyvor-chat-keys-v1', ...[...signatureKeys].sort()].join('\n')
  return toBase64url(new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(text))))
}

/** The person's profile and the text of their code, signed by this phone's chat device. Lens's 404 when they have no
 * handle yet reaches the caller. */
export async function myCode(client: BffClient): Promise<{ me: ChatProfile; text: string }> {
  const me = await client.chatMe()
  if (!(await thisChatDevice())) throw new Error('Encrypted chats are not on for this phone yet.')
  const fingerprint = await keysFingerprint((await client.chatDevices()).filter((d) => !d.revoked_at).map((d) => d.signature_key))
  const [signature] = await mls().call(Op.signCode, [utf8(me.handle), fingerprint])
  return { me, text: personCodeText({ handle: me.handle, fingerprint, signature }) }
}

const checkedKey = (personId: string) => `talyvor.chat-keys-checked.${personId}`
const keptKey = (personId: string) => `talyvor.chat-code-kept.${personId}`

const missing = (err: unknown) => err instanceof BffError && (err.status === 404 || err.status === 403)

/** Their devices as Lens lists them, or null while Lens shows them only to their contacts. */
async function theirKeys(client: BffClient, personId: string): Promise<string[] | null> {
  try {
    return (await client.chatPeopleDevices(personId)).devices.map((d) => d.signature_key)
  } catch (err) {
    if (missing(err)) return null
    throw err
  }
}

/** Compares a code with the keys Lens gives for the person. Only a match is kept. */
async function compare(client: BffClient, person: ChatPerson, code: PersonCode): Promise<'match' | 'mismatch' | 'later'> {
  if (!PERSON.test(person.id)) return 'mismatch'
  const keys = await theirKeys(client, person.id)
  if (!keys) return 'later'
  if ((await keysFingerprint(keys)) !== code.fingerprint) return 'mismatch'
  let signed = false
  for (const key of keys) {
    const [ok] = await mls().call(Op.verifyCode, [key, utf8(code.handle), code.fingerprint, code.signature])
    if ((signed = fromBase64url(ok)[0] === 1)) break
  }
  if (!signed) return 'mismatch'
  await SecureStore.setItemAsync(checkedKey(person.id), code.fingerprint)
  return 'match'
}

/** B68.32 — what a scanned code is: the person with that handle, and whether their keys match it. Sends nothing. */
export async function scanPersonCode(client: BffClient, code: PersonCode): Promise<Scanned> {
  let person: ChatPerson | null
  try {
    person = await client.findChatPerson(code.handle)
  } catch (err) {
    if (missing(err)) return { kind: 'nobody' }
    throw err
  }
  if (!person || person.handle.toLowerCase() !== code.handle.toLowerCase()) return { kind: 'nobody' }
  const kind = await compare(client, person, code)
  return { kind, person }
}

/** Keeps a scanned code of someone who is not a contact yet, to check their keys once they are. */
export async function keepCode(personId: string, code: PersonCode) {
  if (PERSON.test(personId)) await SecureStore.setItemAsync(keptKey(personId), personCodeText(code))
}

/** On opening their chat: checks a code kept from a scan once Lens shows their keys. Answers what it found, or null
 * when no code waits or Lens doesn't show their keys yet. Once checked, the code is not kept any more. */
export async function checkKeptCode(client: BffClient, person: ChatPerson): Promise<'match' | 'mismatch' | null> {
  if (!PERSON.test(person.id)) return null
  const kept = readPersonCode((await SecureStore.getItemAsync(keptKey(person.id))) ?? '')
  if (!kept) return null
  const found = await compare(client, person, kept)
  if (found === 'later') return null
  await SecureStore.deleteItemAsync(keptKey(person.id))
  return found
}

/** True while the keys Lens gives for the person are the ones a scan of their code checked. */
export async function keysChecked(client: BffClient, personId: string): Promise<boolean> {
  if (!PERSON.test(personId)) return false
  const checked = await SecureStore.getItemAsync(checkedKey(personId))
  if (!checked) return false
  const keys = await theirKeys(client, personId)
  return !!keys && (await keysFingerprint(keys)) === checked
}
