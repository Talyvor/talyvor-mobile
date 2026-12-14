import type { BffClient, ChatGroupEvent } from '@talyvor/bff-client'
import { aesDecryptAsync, aesEncryptAsync, AESEncryptionKey, AESSealedData, CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto'
import { File, Paths } from 'expo-file-system'

import TalyvorMls, { Op } from '../modules/talyvor-mls'
import { chatEpochMoved } from './call-keys'
import { joinChats, readChat, startChat, thisChatDevice } from './chat-device'
import { loadChatStore, MEDIA_FILE, saveChatStore } from './chat-store'
import { fromBase64url, toBase64url } from './keys'
import { planLink } from './plan-services'

// B68.30 — a chat with a person (CHAT-DESIGN.md section 8, screen 4), on the phone's encrypted chat device (B68.28).
// Every message is a small JSON envelope encrypted by MLS on the phone. A photo, file or voice note is sealed on the
// phone with AES-256-GCM under a fresh key, its ciphertext goes to Lens's media store (B68.24), and its key travels only
// inside the encrypted message, so Lens holds ciphertext and nothing else. The history, unread counts and what was read
// stay on the phone (chat-store.ts). A new device in the other person's list is added to the chat and shown as one line.

/** Media Lens takes at most (B68.24's 100 MB). */
export const MEDIA_MAX_BYTES = 100 << 20

/** Where a sealed photo, file or voice note is, and the key that opens it. */
export type Media = { id: string; token: string; key: string; bytes: number }

/** What a line of the chat says. `device` is the phone's own line and is never sent. */
export type Said =
  | { t: 'text'; words: string }
  | { t: 'photo'; media: Media; width: number; height: number }
  | { t: 'voice'; media: Media; ms: number }
  | { t: 'file'; media: Media; name: string; type: string }
  | { t: 'device'; added: number }
  | { t: 'unknown' }
  // B68.31 — money in the chat. A payment is only a reference to Lens's record of it (`entry`, its money entry): the card
  // is drawn from that record, never from the message, and `words` is the message as it came, shown as text when Lens has
  // no such payment. A request and a decline move no money and are what the person said.
  | { t: 'paid'; entry: string; ask?: string; words: string }
  | { t: 'ask'; id: string; amount_minor: number; currency: string; note: string }
  | { t: 'decline'; ask: string }
  // B69.38 — a shared plan. The message carries only the plan's link: the card is drawn from Lens's read of that link
  // (B69.4), never from the message, and `words` is the link as it came, shown as text when it reads as no plan.
  | { t: 'plan'; token: string; words: string }
  // B68.46 — a gift drop in a group. Only a reference to Lens's record of the drop: the card is drawn from that record,
  // never from the message, and `words` is the message as it came, shown as text when Lens has no such drop here.
  | { t: 'gift'; drop: string; words: string }
  // B68.43 — a group's key and name, sent by an admin's phone after it adds people; never a line of the chat. And a
  // membership change, Lens's event drawn as a centred line.
  | { t: 'group'; key: string; name: string }
  | { t: 'member'; event: ChatGroupEvent }

export type MediaSaid = Extract<Said, { media: Media }>

/** `by`: in a group, the identity of the device that sent it (B68.43). */
export type Line = { key: string; at: string; from: 'me' | 'them' | 'talyvor'; said: Said; by?: string }

/** B68.43 — a group as this phone holds it (group-chat.ts): its lines, what was read, the last membership event drawn, and
 * the key its name is sealed under, from the group's own message. */
/** `agent` (B57.272): the group's agent as Lens last listed its people, for the chat list's badge. */
/** `leaving`: B68.86, a member asked to leave and this phone has yet to commit it. `left`: this phone's person left the
 * group, and the phone forgot it but for its name and that line. */
export type GroupChatHeld = { group: string; after: number; lines: Line[]; read: number; events: number; key?: string; name?: string; names?: Record<string, string>; me?: string; agent?: { id: string; name: string }; leaving?: boolean; left?: boolean }

type PersonChat = { group: string; after: number; lines: Line[]; read: number; devices: string[] }
/** `plans`: the plan links this phone has read as a live plan (B69.38). One of them that later reads as no plan was
 * switched off ("No longer shared"); a link never read as a plan was never one, and stays text. */
type Store = { v: 1; welcomes: number; groups: Record<string, string[]>; people: Record<string, PersonChat>; plans?: string[]; chats?: Record<string, GroupChatHeld> }

/** B68.43 — the chat history this phone holds, for group-chat.ts: groups keep theirs under `chats`, by group id. */
export type ChatStore = Store

const utf8 = (s: string) => toBase64url(new TextEncoder().encode(s))

/** False where the app runs without its encryption module: the web and Expo Go. */
export const chatsOnThisPhone = () => TalyvorMls != null

/** True once this phone's chat device is registered with Lens. */
export const chatDeviceOn = async () => (await thisChatDevice()) != null

function mls() {
  if (!TalyvorMls) throw new Error('Encrypted chats need the Talyvor app on a phone.')
  return TalyvorMls
}

async function device(): Promise<string> {
  const id = await thisChatDevice()
  if (!id) throw new Error('Encrypted chats are not on for this phone yet.')
  return id
}

export async function load(): Promise<Store> {
  const raw = await loadChatStore()
  if (raw) {
    const s = JSON.parse(raw) as Store
    if (s.v === 1) return s
  }
  return { v: 1, welcomes: 0, groups: {}, people: {} }
}

// One change to the history at a time: a send and a read of the chat may overlap.
let queue: Promise<unknown> = Promise.resolve()
export function locked<T>(f: () => Promise<T>): Promise<T> {
  const next = queue.then(f, f)
  queue = next.catch(() => undefined)
  return next
}

const ID = /^[A-Za-z0-9_.-]{1,128}$/
const KEY = /^[A-Za-z0-9_-]{43}$/

function readMedia(o: unknown): Media | null {
  if (!o || typeof o !== 'object') return null
  const m = o as Record<string, unknown>
  if (typeof m.id !== 'string' || !ID.test(m.id) || typeof m.token !== 'string' || !ID.test(m.token)) return null
  if (typeof m.key !== 'string' || !KEY.test(m.key) || typeof m.bytes !== 'number' || !(m.bytes >= 0)) return null
  return { id: m.id, token: m.token, key: m.key, bytes: m.bytes }
}

/** A plan's link token, as Lens makes one (Lens economy planShareToken: 32 URL-safe characters). */
const PLAN_TOKEN = /^[A-Za-z0-9_-]{32}$/

/** The token of a plan link this app makes (plan-services.ts planLink), or null for any other address. */
export function planToken(link: string): string | null {
  const token = link.startsWith(planLink('')) ? link.slice(planLink('').length) : ''
  return PLAN_TOKEN.test(token) && link === planLink(token) ? token : null
}

/** The most a request may ask for, in minor units: seven digits and two places, as the amount pad types. */
export const ASK_MAX_MINOR = 999_999_999

const num = (v: unknown, max: number) => (typeof v === 'number' && v >= 0 && v <= max ? v : 0)

/** An opened message's words as a line: an envelope this app sends, or plain words from an older one. */
export function readSaid(words: string): { said: Said; at: string | null } {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(words) as Record<string, unknown>
  } catch {
    return { said: { t: 'text', words }, at: null }
  }
  if (!o || typeof o !== 'object' || o.v !== 1) return { said: { t: 'text', words }, at: null }
  const at = typeof o.at === 'string' && !Number.isNaN(Date.parse(o.at)) ? o.at : null
  const media = readMedia(o.media)
  if (o.t === 'text' && typeof o.words === 'string') return { said: { t: 'text', words: o.words.slice(0, 4000) }, at }
  if (o.t === 'photo' && media) return { said: { t: 'photo', media, width: num(o.width, 20000), height: num(o.height, 20000) }, at }
  if (o.t === 'voice' && media) return { said: { t: 'voice', media, ms: num(o.ms, 3_600_000) }, at }
  if (o.t === 'file' && media && typeof o.name === 'string' && typeof o.type === 'string')
    return { said: { t: 'file', media, name: o.name.slice(0, 200), type: o.type.slice(0, 100) }, at }
  if (o.t === 'paid' && typeof o.entry === 'string' && ID.test(o.entry))
    return { said: { t: 'paid', entry: o.entry, ...(typeof o.ask === 'string' && ID.test(o.ask) ? { ask: o.ask } : {}), words }, at }
  if (o.t === 'paid') return { said: { t: 'text', words }, at }
  if (
    o.t === 'ask' &&
    typeof o.id === 'string' &&
    ID.test(o.id) &&
    Number.isSafeInteger(o.amount_minor) &&
    (o.amount_minor as number) > 0 &&
    (o.amount_minor as number) <= ASK_MAX_MINOR &&
    typeof o.currency === 'string' &&
    /^[A-Z]{3,5}$/.test(o.currency)
  )
    return { said: { t: 'ask', id: o.id, amount_minor: o.amount_minor as number, currency: o.currency, note: typeof o.note === 'string' ? o.note.slice(0, 140) : '' }, at }
  if (o.t === 'decline' && typeof o.ask === 'string' && ID.test(o.ask)) return { said: { t: 'decline', ask: o.ask }, at }
  if (o.t === 'group' && typeof o.key === 'string' && KEY.test(o.key) && typeof o.name === 'string') return { said: { t: 'group', key: o.key, name: o.name.slice(0, 100) }, at }
  if (o.t === 'gift') {
    const shown = typeof o.words === 'string' ? o.words.slice(0, 4000) : words
    return { said: typeof o.drop === 'string' && ID.test(o.drop) ? { t: 'gift', drop: o.drop, words: shown } : { t: 'text', words: shown }, at }
  }
  if (o.t === 'plan') {
    const link = typeof o.link === 'string' ? o.link.slice(0, 4000) : words
    const token = planToken(link)
    return { said: token ? { t: 'plan', token, words: link } : { t: 'text', words: link }, at }
  }
  return { said: { t: 'unknown' }, at }
}

/** A sender's time, never later than now. */
const when = (at: string | null) => (at && Date.parse(at) <= Date.now() + 60_000 ? at : new Date().toISOString())

/** The identities of the person's live chat devices, trusted by this phone so their devices may be in its chats. */
async function trustTheirs(client: BffClient, personId: string) {
  const theirs = await client.chatPeopleDevices(personId)
  const identities = new Set<string>()
  for (const d of theirs.devices) identities.add((await mls().call(Op.trust, [d.credential, d.signature_key]))[0])
  return { devices: theirs.devices.map((d) => d.device_id), identities }
}

/** The identities of this person's own live chat devices, this phone's among them. */
export async function trustMine(client: BffClient) {
  const identities = new Set<string>()
  for (const d of await client.chatDevices()) if (!d.revoked_at) identities.add((await mls().call(Op.trust, [d.credential, d.signature_key]))[0])
  return identities
}

/** Adds the person's devices that are new since this phone last looked to the chat. A Commit Lens refuses (another
 * one won the epoch) adds nothing, and the next read tries again. Claiming hands out one key package of each of their
 * devices; their phones give Lens more when they run low. */
async function addTheirNewDevices(client: BffClient, personId: string, chat: PersonChat, fresh: string[]): Promise<number> {
  const native = mls()
  const packages = (await client.claimChatKeyPackages(personId)).devices.filter((d) => fresh.includes(d.device_id) && d.key_package).map((d) => d.key_package!)
  if (!packages.length) return 0
  const [commit, welcome] = await native.call(Op.addMembers, [chat.group, ...packages])
  try {
    await client.postChatMessage(await device(), chat.group, commit, welcome)
  } catch (err) {
    await native.call(Op.discardPendingCommit, [chat.group])
    throw err
  }
  await native.call(Op.mergePendingCommit, [chat.group])
  chatEpochMoved(chat.group)
  return packages.length
}

/** B68.43 — a chat joined that has a name at Lens is a group, never a person's chat: kept with the groups. */
export async function noteGroups(client: BffClient, me: string, store: Store, groups: readonly string[]) {
  for (const g of groups) {
    if (store.chats?.[g]) continue
    // A chat that can't be read as a group now is read again on the next look; until then it is nobody's.
    const info = await Promise.resolve()
      .then(() => client.chatGroup(me, g))
      .catch(() => null)
    if (info?.name) (store.chats ??= {})[g] = { group: g, after: 0, lines: [], read: 0, events: 0 }
  }
}

/** The chat with the person as this phone holds it. */
export type PersonChatView = { lines: Line[]; unread: number }

const view = (chat: PersonChat): PersonChatView => {
  const theirs = chat.lines.filter((l) => l.from === 'them').length
  return { lines: chat.lines, unread: Math.max(0, theirs - chat.read) }
}

/** Opens the chat with the person personId (Lens B68.23's cp_ id): joins it when they started it, starts it when
 * nobody has, adds their new devices, and reads what is new. Answers the chat as the phone holds it. */
export function openPersonChat(client: BffClient, personId: string): Promise<PersonChatView> {
  return locked(async () => {
    const native = mls()
    const me = await device()
    const store = await load()
    const theirs = await trustTheirs(client, personId)
    const mine = await trustMine(client)

    // Invitations waiting for this phone: each chat joined is kept with its members, for whichever person it is with.
    const joined = await joinChats(client, store.welcomes)
    store.welcomes = joined.last
    for (const g of joined.groups) store.groups[g] = await native.call(Op.members, [g])
    await noteGroups(client, me, store, joined.groups)

    let chat = store.people[personId]
    if (!chat) {
      // B68.43 — a group is never a person's chat.
      const taken = new Set([...Object.values(store.people).map((p) => p.group), ...Object.keys(store.chats ?? {})])
      // A chat is theirs only when they are in it and nobody else is: every member is one of their devices or mine.
      const theirGroup = Object.keys(store.groups).find(
        (g) => !taken.has(g) && store.groups[g].some((m) => theirs.identities.has(m)) && store.groups[g].every((m) => theirs.identities.has(m) || mine.has(m)),
      )
      const group = theirGroup ?? (await startChat(client, personId))
      if (!theirGroup) store.groups[group] = await native.call(Op.members, [group])
      chat = { group, after: 0, lines: [], read: 0, devices: theirs.devices }
      store.people[personId] = chat
    }

    const known = new Set(chat.devices)
    const fresh = theirs.devices.filter((d) => !known.has(d))
    if (fresh.length) {
      const added = await addTheirNewDevices(client, personId, chat, fresh).catch(() => -1)
      if (added >= 0) {
        if (added > 0) chat.lines.push({ key: `d${me}-${Date.now()}`, at: new Date().toISOString(), from: 'talyvor', said: { t: 'device', added } })
        chat.devices = theirs.devices
      }
    } else chat.devices = theirs.devices

    for (let more = true; more; ) {
      const before = chat.after
      const page = await readChat(client, chat.group, chat.after)
      chat.after = page.last
      for (const l of page.lines) {
        if (l.kind !== 'text') continue
        const { said, at } = readSaid(l.words)
        // Words from another of my own phones are mine; from a device that is neither theirs nor mine, nothing is shown.
        const from = theirs.identities.has(l.sender) ? 'them' : mine.has(l.sender) ? 'me' : null
        if (from) chat.lines.push({ key: `s${l.seq}`, at: when(at), from, said })
      }
      more = page.more && page.last > before
    }
    await saveChatStore(JSON.stringify(store))
    return view(chat)
  })
}

/** B68.34 — a person's chat as this phone holds it, for its row in the chat list: the last line that says something
 * (never the phone's own line about a device) and how many of their lines are unread. */
export type PersonChatSummary = { last: Line | null; unread: number }

/** Every person's chat this phone holds, read from the phone alone: Lens never sends a preview for a person's chat. */
export async function personChatSummaries(): Promise<Record<string, PersonChatSummary>> {
  if (!chatsOnThisPhone()) return {}
  const store = await load()
  const out: Record<string, PersonChatSummary> = {}
  for (const [id, chat] of Object.entries(store.people)) {
    const last = chat.lines.findLast((l) => l.said.t !== 'device' && l.said.t !== 'unknown') ?? null
    out[id] = { last, unread: view(chat).unread }
  }
  return out
}

/** B68.51 — each person's chat this phone holds, by the chat's MLS group id: whose call rings is found from these. */
export async function personChatGroups(): Promise<{ person: string; group: string }[]> {
  if (!chatsOnThisPhone()) return []
  return Object.entries((await load()).people).map(([person, chat]) => ({ person, group: chat.group }))
}

/** Reads what is new in each chat this phone already holds with one of contacts (never someone blocked or removed), one
 * after another. It never starts a chat; one that can't be read now is read on the next try. */
export async function catchUpPersonChats(client: BffClient, contacts: readonly string[]): Promise<void> {
  if (!chatsOnThisPhone() || !(await chatDeviceOn())) return
  const held = (await load()).people
  for (const id of contacts) if (held[id]) await openPersonChat(client, id).catch(() => undefined)
}

/** Everything the person wrote is read: unread counts stay on the phone. */
export function markPersonChatRead(personId: string): Promise<void> {
  return locked(async () => {
    const store = await load()
    const chat = store.people[personId]
    if (!chat) return
    chat.read = chat.lines.filter((l) => l.from === 'them').length
    await saveChatStore(JSON.stringify(store))
  })
}

/** Encrypts what is said on the phone and gives Lens the ciphertext, naming the media it carries the key of. */
function post(client: BffClient, personId: string, said: Exclude<Said, { t: 'device' | 'unknown' }>, body: object = said): Promise<Line> {
  return locked(async () => {
    const store = await load()
    const chat = store.people[personId]
    if (!chat) throw new Error('Open the chat first.')
    const at = new Date().toISOString()
    const [message] = await mls().call(Op.encrypt, [chat.group, utf8(JSON.stringify({ v: 1, at, ...body }))])
    const { seq } = await client.postChatMessage(await device(), chat.group, message, undefined, 'media' in said ? [said.media.id] : undefined)
    const line: Line = { key: `s${seq}`, at, from: 'me', said }
    chat.lines.push(line)
    await saveChatStore(JSON.stringify(store))
    return line
  })
}

/** Sends words to the person, encrypted on the phone. */
export const sendWords = (client: BffClient, personId: string, words: string) => post(client, personId, { t: 'text', words })

/** B68.31 — tells the person about a payment Lens has made to them: the message carries only the payment's money entry
 * (and the request it pays), so their phone draws the card from Lens's own record of it. */
export function sendPaid(client: BffClient, personId: string, entry: string, ask?: string): Promise<Line> {
  const body = { t: 'paid' as const, entry, ...(ask ? { ask } : {}) }
  return post(client, personId, { ...body, words: JSON.stringify(body) }, body)
}

/** B69.38 — shares a plan with the person: the message carries only the plan's link, read on their phone as its page
 * shows it. The link was just read as a live plan, so this phone knows it was one. */
export async function sendPlan(client: BffClient, personId: string, token: string): Promise<Line> {
  const link = planLink(token)
  const line = await post(client, personId, { t: 'plan', token, words: link }, { t: 'plan', link })
  await markPlansSeen([token])
  return line
}

/** B69.38 — the plan links this phone has read as a live plan. */
export async function plansSeen(): Promise<Set<string>> {
  return new Set((await load()).plans ?? [])
}

/** B69.38 — keeps that these links were read as a live plan, so one switched off later says "No longer shared". */
export function markPlansSeen(tokens: readonly string[]): Promise<void> {
  return locked(async () => {
    const store = await load()
    const seen = new Set(store.plans ?? [])
    const before = seen.size
    for (const t of tokens) seen.add(t)
    if (seen.size === before) return
    store.plans = [...seen]
    await saveChatStore(JSON.stringify(store))
  })
}

/** B68.31 — asks the person for an amount (Request, or half a bill for Split). It moves no money and nothing is signed. */
export function sendAsk(client: BffClient, personId: string, amountMinor: number, currency: string, note: string): Promise<Line> {
  return post(client, personId, { t: 'ask', id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, amount_minor: amountMinor, currency, note: note.slice(0, 140) })
}

/** B68.31 — says no to the person's request. Nothing moves. */
export const sendDecline = (client: BffClient, personId: string, ask: string) => post(client, personId, { t: 'decline', ask })

/** Seals bytes on the phone with a fresh AES-256-GCM key. Answers the ciphertext (nonce, ciphertext and tag) and the key. */
export async function sealMedia(bytes: Uint8Array): Promise<{ sealed: Uint8Array; key: string }> {
  const key = await AESEncryptionKey.generate()
  const sealed = await aesEncryptAsync(bytes, key)
  return { sealed: await sealed.combined(), key: toBase64url(await key.bytes()) }
}

type MediaKind = Omit<Extract<Said, { t: 'photo' }>, 'media'> | Omit<Extract<Said, { t: 'voice' }>, 'media'> | Omit<Extract<Said, { t: 'file' }>, 'media'>

/** Sends a photo, file or voice note: sealed on the phone, its ciphertext to Lens's media store, its key inside the
 * encrypted message. */
export async function sendMedia(client: BffClient, personId: string, bytes: Uint8Array, kind: MediaKind): Promise<Line> {
  if (bytes.length > MEDIA_MAX_BYTES) throw new Error('That is over 100 MB, too big to send.')
  const { sealed, key } = await sealMedia(bytes)
  const up = await client.uploadChatMedia(await device(), sealed as Uint8Array<ArrayBuffer>)
  return post(client, personId, { ...kind, media: { id: up.id, token: up.token, key, bytes: bytes.length } } as MediaSaid)
}

/** Fetches media a message named and opens it on the phone. Refuses bytes that were altered. */
export async function openMedia(client: BffClient, media: Media): Promise<Uint8Array> {
  const sealed = await client.chatMedia(await device(), media.id, media.token)
  return aesDecryptAsync(AESSealedData.fromCombined(sealed), await AESEncryptionKey.import(fromBase64url(media.key)))
}

const EXT: Record<string, string> = { photo: 'jpg', voice: 'm4a' }

/** Opened media as a file in the app's cache, for the photo, the player or sharing; opened once per media and key, and
 * erased with the chats (chat-store.ts). */
export async function mediaFile(client: BffClient, said: MediaSaid): Promise<string> {
  const ext = said.t === 'file' ? (said.name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] ?? 'bin') : EXT[said.t]
  const keyed = (await digestStringAsync(CryptoDigestAlgorithm.SHA256, said.media.key)).slice(0, 16)
  const file = new File(Paths.cache, `${MEDIA_FILE}${said.media.id}-${keyed}.${ext}`)
  if (!file.exists) {
    const bytes = await openMedia(client, said.media)
    file.create()
    file.write(bytes)
  }
  return file.uri
}
