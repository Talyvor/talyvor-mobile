import type { BffClient, ChatGroupAgent, ChatGroupEvent, ChatGroupPerson, ChatWhoMayAsk } from '@talyvor/bff-client'
import { aesDecryptAsync, aesEncryptAsync, AESEncryptionKey, AESSealedData, getRandomBytes } from 'expo-crypto'

import TalyvorMls, { Op } from '../modules/talyvor-mls'
import { chatEpochMoved } from './call-keys'
import { joinChats, readChat, thisChatDevice, trustGroupDevices } from './chat-device'
import { saveChatStore } from './chat-store'
import { fromBase64url, toBase64url } from './keys'
import { type ChatStore, type GroupChatHeld, type Line, load, locked, noteGroups, readSaid, trustMine } from './person-chat'

// B68.43 — groups on the phone (CHAT-DESIGN.md section 8, screen 6, without the pot), on the encrypted chat device
// (B68.28) and Lens's groups with admins (B68.37), invite links (B68.38) and agents as members (B68.39). Every message is
// encrypted by MLS on the phone, as in a person's chat. The group's name is sealed on the phone with AES-256-GCM under a
// key only the group's own encrypted message carries, so Lens keeps the name as ciphertext. Who may add, remove or make
// someone admin is Lens's rule, read from each Commit: the phone asks, and shows Lens's answer when it is no.

/** The most people one group holds (Lens ChatGroupMaxPeople). */
export const GROUP_MAX_PEOPLE = 250

const utf8 = (s: string) => toBase64url(new TextEncoder().encode(s))

function mls() {
  if (!TalyvorMls) throw new Error('Encrypted chats need the Talyvor app on a phone.')
  return TalyvorMls
}

async function device(): Promise<string> {
  const id = await thisChatDevice()
  if (!id) throw new Error('Encrypted chats are not on for this phone yet.')
  return id
}

/** Seals words under the group's key on the phone: nonce, ciphertext and tag, base64url. */
export async function sealName(name: string, key: string): Promise<string> {
  const sealed = await aesEncryptAsync(new TextEncoder().encode(name), await AESEncryptionKey.import(fromBase64url(key)))
  return toBase64url(await sealed.combined())
}

/** Opens a name sealed under the group's key, or null when it does not open. */
export async function openName(sealed: string, key: string): Promise<string | null> {
  try {
    const plain = await aesDecryptAsync(AESSealedData.fromCombined(fromBase64url(sealed)), await AESEncryptionKey.import(fromBase64url(key)))
    return new TextDecoder().decode(plain)
  } catch {
    return null
  }
}

/** Who sent a line in a group: one of its people, or an agent. */
export type GroupWho = { person: string | null; agent?: ChatGroupAgent }

/** An agent's credential names it as one (Lens B68.39's chatAgentCredentialIdentity): its label is drawn from that,
 * whatever else is known, so an agent's line always carries it. */
export function agentOfIdentity(identity: string): ChatGroupAgent | null {
  try {
    const o = JSON.parse(new TextDecoder().decode(fromBase64url(identity))) as Record<string, unknown>
    if (!o || typeof o.agent !== 'string' || typeof o.name !== 'string') return null
    return { id: o.agent, name: o.name.slice(0, 80), label: 'AI agent', owner: typeof o.owner === 'string' ? o.owner : null, owner_name: typeof o.owner_name === 'string' ? o.owner_name.slice(0, 80) : '' }
  } catch {
    return null
  }
}

/** A group as the phone shows it. `you`: this person's own place in it, for what an admin may press. */
export type GroupView = {
  group: string
  name: string | null
  people: ChatGroupPerson[]
  you: ChatGroupPerson | null
  who: Record<string, GroupWho>
  lines: Line[]
  unread: number
  /** what the phone can call each person, agent and device in the group */
  names: Record<string, string>
  /** B68.86 — this person, once they left: no longer one of the group's people, still "You" in its last line */
  me?: string
}

function held(store: ChatStore, group: string): GroupChatHeld {
  const chat = store.chats?.[group]
  if (!chat) throw new Error('This group is not on this phone.')
  return chat
}

const view = (chat: GroupChatHeld, info: { name: string | null; people: ChatGroupPerson[] }, who: Record<string, GroupWho>): GroupView => {
  const theirs = chat.lines.filter((l) => l.from === 'them').length
  return { group: chat.group, name: info.name, people: info.people, you: info.people.find((p) => p.you) ?? null, who, lines: chat.lines, unread: Math.max(0, theirs - chat.read), names: chat.names ?? {} }
}

/** Every live device of the group's people as an identity, trusted on this phone: Lens's list of the group's devices
 * (B68.85), or else each person's own devices as their contact. */
async function roster(client: BffClient, me: string, group: string, people: readonly ChatGroupPerson[]): Promise<Map<string, GroupWho>> {
  const got = await trustGroupDevices(client, me, group).catch(() => null)
  if (got) return got
  const who = new Map<string, GroupWho>()
  for (const p of people) {
    if (!p.person || p.you) continue
    const theirs = await client.chatPeopleDevices(p.person).catch(() => null)
    for (const d of theirs?.devices ?? []) who.set((await mls().call(Op.trust, [d.credential, d.signature_key]))[0]!, { person: p.person })
  }
  return who
}

/** Encrypts an envelope for the group and gives Lens the ciphertext. */
async function postTo(client: BffClient, me: string, group: string, body: object): Promise<number> {
  const [message] = await mls().call(Op.encrypt, [group, utf8(JSON.stringify({ v: 1, at: new Date().toISOString(), ...body }))])
  return (await client.postChatMessage(me, group, message)).seq
}

/** Sends a Commit: Lens keeps it (or refuses it, when this phone may not, and nothing changes), then the group moves on. */
async function commit(client: BffClient, me: string, group: string, out: string[]) {
  const native = mls()
  try {
    await client.postChatMessage(me, group, out[0]!, out[1])
  } catch (err) {
    await native.call(Op.discardPendingCommit, [group])
    throw err
  }
  await native.call(Op.mergePendingCommit, [group])
  chatEpochMoved(group)
}

/** One key package of each live device of the people, each device trusted first. */
async function packagesOf(client: BffClient, me: string, people: readonly string[]): Promise<string[]> {
  const packages: string[] = []
  for (const p of people)
    for (const d of (await client.claimChatKeyPackages(p)).devices) {
      if (d.device_id === me || !d.key_package) continue
      await mls().call(Op.trust, [d.credential, d.signature_key])
      packages.push(d.key_package)
    }
  return packages
}

/** Makes a group named name with people (their chat profile ids): this phone's person is its first admin. The name is
 * sealed on the phone before Lens keeps it, and its key goes to the people inside the group's first message. */
export function createGroup(client: BffClient, name: string, people: readonly string[]): Promise<string> {
  return locked(async () => {
    const native = mls()
    const me = await device()
    const title = name.trim().slice(0, 100)
    if (!title) throw new Error('Give the group a name.')
    if (!people.length) throw new Error('Choose at least one person.')
    const packages = await packagesOf(client, me, people)
    if (!packages.length) throw new Error('Nobody you chose has a phone to chat on yet.')
    const [group] = await native.call(Op.createGroup, [])
    await client.createChatGroup(me, group!)
    const key = toBase64url(getRandomBytes(32))
    await client.setChatGroupProfile(me, group!, await sealName(title, key))
    await commit(client, me, group!, await native.call(Op.addMembers, [group!, ...packages]))
    await postTo(client, me, group!, { t: 'group', key, name: title })
    const store = await load()
    store.groups[group!] = await native.call(Op.members, [group!])
    ;(store.chats ??= {})[group!] = { group: group!, after: 0, lines: [], read: 0, events: 0, key, name: title }
    await saveChatStore(JSON.stringify(store))
    return group!
  })
}

/** Gives the people just added the group's key and name, in the epoch they joined. */
async function shareKey(client: BffClient, me: string, chat: GroupChatHeld) {
  if (chat.key && chat.name) await postTo(client, me, chat.group, { t: 'group', key: chat.key, name: chat.name })
}

/** An admin adds people (chat profile ids) to the group. A member's add is refused by Lens and changes nothing. */
export function addToGroup(client: BffClient, group: string, people: readonly string[]): Promise<void> {
  return locked(async () => {
    const me = await device()
    const chat = held(await load(), group)
    const packages = await packagesOf(client, me, people)
    if (!packages.length) throw new Error('Nobody you chose has a phone to chat on yet.')
    await commit(client, me, group, await mls().call(Op.addMembers, [group, ...packages]))
    await shareKey(client, me, chat)
  })
}

/** The agent's owner adds their agent (Lens B68.39): Lens makes its device and key package, this phone trusts its keys
 * and commits the add. */
export function addMyAgent(client: BffClient, group: string, agentId: string): Promise<ChatGroupAgent> {
  return locked(async () => {
    const me = await device()
    const chat = held(await load(), group)
    const ready = await client.addChatGroupAgent(me, group, agentId)
    if (!ready.signature_key) throw new Error('Agents can’t be added to a group from the phone yet.')
    await mls().call(Op.trust, [ready.credential, ready.signature_key])
    await commit(client, me, group, await mls().call(Op.addMembers, [group, ready.key_package]))
    await shareKey(client, me, chat)
    return ready.agent
  })
}

/** An admin removes a person or an agent from the group: every device of theirs goes in one Commit. */
export function removeFromGroup(client: BffClient, group: string, whom: { person?: string; agent?: string }): Promise<void> {
  return locked(async () => {
    const me = await device()
    const info = await client.chatGroup(me, group)
    const who = await roster(client, me, group, info.people ?? [])
    const identities = [...who].filter(([, w]) => (whom.person ? w.person === whom.person : w.agent?.id === whom.agent)).map(([id]) => id)
    if (!identities.length) throw new Error('They are not in this group any more.')
    await commit(client, me, group, await mls().call(Op.removeMembers, [group, ...identities]))
  })
}

/** B68.86 — this phone's person leaves the group, admin or member: their device's Remove of itself goes to Lens, which
 * the next member's phone to read it commits. The phone then forgets the group, its keys and its messages, and keeps only
 * its name and "You left". */
export function leaveGroup(client: BffClient, group: string): Promise<void> {
  return locked(async () => {
    const native = mls()
    const me = await device()
    const store = await load()
    const chat = held(store, group)
    if (chat.left) return
    const [asked] = await native.call(Op.leave, [group])
    await client.postChatMessage(me, group, asked!)
    await native.call(Op.forgetGroup, [group])
    const at = new Date().toISOString()
    const event: ChatGroupEvent = { id: 0, seq: 0, kind: 'left', by: null, person: chat.me ?? null, at }
    store.chats![group] = { group, after: chat.after, lines: [{ key: 'left', at, from: 'talyvor', said: { t: 'member', event } }], read: 0, events: chat.events, name: chat.name, me: chat.me, left: true }
    delete store.groups[group]
    await saveChatStore(JSON.stringify(store))
  })
}

/** B68.86 — commits the asks to leave this phone has read. Lens keeps the first member's Commit and records "left"; a
 * 409 means another phone's came first, and reading it next time takes the ask with it. */
async function commitLeaves(client: BffClient, me: string, chat: GroupChatHeld) {
  const out = await mls()
    .call(Op.commitLeaves, [chat.group])
    .catch(() => null)
  if (!out) {
    chat.leaving = false
    return
  }
  await commit(client, me, chat.group, out)
    .then(() => (chat.leaving = false))
    .catch(() => undefined)
}

/** An admin makes one of the group's people an admin, or a member again. */
export async function setGroupRole(client: BffClient, group: string, person: string, role: 'admin' | 'member') {
  await client.setChatGroupRole(await device(), group, person, role)
}

/** B68.104 — an admin of the group approves one of its agents for everyone or only its owner, or sets it back to
 * waiting, from this phone's chat device as every admin's change to the group is. Lens decides who may. */
export async function setWhoMayAsk(client: BffClient, group: string, agent: string, who: ChatWhoMayAsk) {
  await client.setChatGroupAgentAsk(await device(), group, agent, who)
}

/** B68.104 — who may ask an agent here, in words, as the web says it (suite B68.103); owner is "you" when it is yours. */
export function whoMayAskWords(who: ChatWhoMayAsk | undefined, owner: string): string {
  if (who === 'everyone') return 'Everyone here can ask it'
  if (who === 'owner') return `Only ${owner} can ask it`
  return 'Waiting for an admin'
}

/** Opens the group: joins what waits for this phone, trusts its people's devices, reads what is new, and draws each
 * membership change where it happened. */
export function openGroupChat(client: BffClient, group: string): Promise<GroupView> {
  return locked(async () => {
    const native = mls()
    const me = await device()
    const store = await load()
    const joined = await joinChats(client, store.welcomes)
    store.welcomes = joined.last
    for (const g of joined.groups) {
      // Added again after leaving: the group starts afresh on this phone.
      if (store.chats?.[g]?.left) delete store.chats[g]
      store.groups[g] = await native.call(Op.members, [g])
    }
    await noteGroups(client, me, store, joined.groups)
    const chat = held(store, group)
    if (chat.left) return { group, name: chat.name ?? null, people: [], you: null, who: {}, lines: chat.lines, unread: 0, names: {}, me: chat.me }
    const info = await client.chatGroup(me, group)
    const people = info.people ?? []
    const who = await roster(client, me, group, people)
    const mine = await trustMine(client)

    const read: { seq: number; line?: Line; members?: boolean }[] = []
    for (let more = true; more; ) {
      const before = chat.after
      const page = await readChat(client, group, chat.after)
      chat.after = page.last
      for (const l of page.lines) {
        if (l.kind === 'members') {
          // Any Commit takes every ask to leave read before it.
          chat.leaving = false
          read.push({ seq: l.seq, members: true })
          continue
        }
        if (l.kind === 'leaving') {
          chat.leaving = true
          continue
        }
        const { said, at } = readSaid(l.words)
        if (said.t === 'group') {
          // Only an admin's device gives the group its key and name, and a key once kept is never replaced.
          const sender = who.get(l.sender)
          const admin = !!sender?.person && people.some((p) => p.person === sender.person && p.role === 'admin')
          if (admin && !chat.key) chat.key = said.key
          if (admin && said.key === chat.key) chat.name = said.name
          continue
        }
        const from = mine.has(l.sender) ? 'me' : 'them'
        const stamp = at && Date.parse(at) <= Date.now() + 60_000 ? at : new Date().toISOString()
        read.push({ seq: l.seq, line: { key: `s${l.seq}`, at: stamp, from, said, by: l.sender } })
      }
      more = page.more && page.last > before
    }
    if (chat.leaving) await commitLeaves(client, me, chat)
    // Membership changes, each placed by the message it came with.
    const events: ChatGroupEvent[] = await client.chatGroupEvents(me, group, chat.events).catch(() => [])
    for (const e of events) {
      chat.events = Math.max(chat.events, e.id)
      read.push({ seq: e.seq, line: { key: `e${e.id}`, at: e.at, from: 'talyvor', said: { t: 'member', event: e } } })
    }
    read.sort((a, b) => a.seq - b.seq)
    for (const r of read) if (r.line) chat.lines.push(r.line)
    store.groups[group] = await native.call(Op.members, [group]).catch(() => store.groups[group] ?? [])
    await saveChatStore(JSON.stringify(store))

    const name = info.name && chat.key ? await openName(info.name, chat.key) : null
    if (name) chat.name = name
    const whoOf: Record<string, GroupWho> = {}
    for (const [id, w] of who) whoOf[id] = w
    // Names the phone can say: a contact's, Lens's name for each of the group's people (B68.85), and each agent's.
    const names: Record<string, string> = { ...chat.names }
    for (const p of (await client.chatContacts().catch(() => null))?.contacts ?? []) names[p.id] = p.name || p.handle
    for (const p of people) {
      if (p.person && (p.name || p.handle)) names[p.person] = (p.name || p.handle)!
      if (p.agent) names[p.agent.id] = p.agent.name
    }
    for (const [id, w] of who) {
      const n = w.agent?.name ?? (w.person ? names[w.person] : undefined)
      if (n) names[id] = n
    }
    chat.names = names
    chat.me = people.find((p) => p.you)?.person ?? undefined
    // B57.272 — the group's agent, from Lens's list of its people, for its row's badge.
    const agent = people.find((p) => p.agent)?.agent
    chat.agent = agent ? { id: agent.id, name: agent.name } : undefined
    await saveChatStore(JSON.stringify(store))
    return view(chat, { name: name ?? chat.name ?? null, people }, whoOf)
  })
}

/** Everything in the group is read: unread counts stay on the phone. */
export function markGroupRead(group: string): Promise<void> {
  return locked(async () => {
    const store = await load()
    const chat = store.chats?.[group]
    if (!chat) return
    chat.read = chat.lines.filter((l) => l.from === 'them').length
    await saveChatStore(JSON.stringify(store))
  })
}

/** Sends words to the group, encrypted on the phone. */
export function sendGroupWords(client: BffClient, group: string, words: string): Promise<Line> {
  return locked(async () => {
    const store = await load()
    const chat = held(store, group)
    const at = new Date().toISOString()
    const seq = await postTo(client, await device(), group, { t: 'text', words })
    const line: Line = { key: `s${seq}`, at, from: 'me', said: { t: 'text', words } }
    chat.lines.push(line)
    await saveChatStore(JSON.stringify(store))
    return line
  })
}

/** B68.46 — tells the group of a gift dropped in it: the drop's id, and words for a phone that can't read Lens's record. */
export function sendGroupGift(client: BffClient, group: string, drop: string, words: string): Promise<Line> {
  return locked(async () => {
    const store = await load()
    const chat = held(store, group)
    const at = new Date().toISOString()
    const seq = await postTo(client, await device(), group, { t: 'gift', drop, words })
    const line: Line = { key: `s${seq}`, at, from: 'me', said: { t: 'gift', drop, words } }
    chat.lines.push(line)
    await saveChatStore(JSON.stringify(store))
    return line
  })
}

/** What a membership change says, as a centred line. names: by person, agent and device identity; me: this person. */
export function memberWords(e: ChatGroupEvent, names: Record<string, string>, me?: string): string {
  const named = (id: string | null) => (id && id === me ? 'you' : (id && names[id]) || 'Someone')
  const subject = e.agent ? e.agent.name : named(e.person)
  const by = e.by ? named(e.by) : null
  const By = by === 'you' ? 'You' : by
  const Subject = subject === 'you' ? 'You' : subject
  switch (e.kind) {
    case 'added':
      if (e.agent) return `${By ?? 'Someone'} added ${subject}, an AI agent`
      return By && e.by !== e.person ? `${By} added ${subject}` : `${Subject} joined`
    case 'removed':
      return `${By ?? 'Someone'} removed ${subject}`
    case 'left':
      return `${Subject} left`
    case 'made_admin':
      return By ? `${By} made ${subject} an admin` : `${Subject} became an admin`
    case 'made_member':
      return `${Subject} ${subject === 'you' ? 'are' : 'is'} no longer an admin`
    // B68.104 — an admin's choice of who may ask an agent here (Lens B68.102).
    case 'agent_ask_everyone':
      return `${By ?? 'Someone'} let everyone here ask ${subject}`
    case 'agent_ask_owner':
      return `${By ?? 'Someone'} let only ${e.agent?.owner && e.agent.owner === me ? 'you' : e.agent?.owner_name || 'its owner'} ask ${subject}`
    case 'agent_ask_pending':
      return `${By ?? 'Someone'} set ${subject} back to waiting for an admin`
    default:
      return ''
  }
}

/** A group as the chat list shows it, read from the phone alone: its last line, with who said it, or a change's words. */
/** `agent`: the group's agent as Lens last listed its people, for the row's badge (B57.272). */
export type GroupSummary = { group: string; name: string | null; last: (Line & { name?: string; words?: string }) | null; unread: number; agent?: { id: string; name: string } | null }

/** Every group this phone holds. */
export async function groupSummaries(): Promise<GroupSummary[]> {
  if (!TalyvorMls) return []
  const store = await load()
  return Object.values(store.chats ?? {}).map((chat) => {
    const line = chat.lines.findLast((l) => l.said.t !== 'unknown') ?? null
    const names = chat.names ?? {}
    const last = !line ? null : line.said.t === 'member' ? { ...line, words: memberWords(line.said.event, names, chat.me) } : { ...line, name: line.by ? names[line.by] : undefined }
    const theirs = chat.lines.filter((l) => l.from === 'them').length
    return { group: chat.group, name: chat.name ?? null, last, unread: Math.max(0, theirs - chat.read), agent: chat.agent ?? null }
  })
}

/** Reads what is new in every group this phone holds, one after another; one that can't be read now waits. */
export async function catchUpGroups(client: BffClient): Promise<void> {
  const me = TalyvorMls ? await thisChatDevice() : null
  if (!me) return
  // A chat joined before Lens could say it was a group is looked at again, unless it is already a person's.
  await locked(async () => {
    const store = await load()
    const people = new Set(Object.values(store.people).map((p) => p.group))
    const unknown = Object.keys(store.groups).filter((g) => !people.has(g) && !store.chats?.[g])
    if (!unknown.length) return
    await noteGroups(client, me, store, unknown)
    await saveChatStore(JSON.stringify(store))
  })
  for (const g of Object.keys((await load()).chats ?? {})) await openGroupChat(client, g).catch(() => undefined)
}

/** The address an invite link has: the app opens it, and its token never reaches a server in a path. */
export const INVITE_LINK = 'https://app.talyvor.com/join-chat#'

export const inviteLink = (token: string) => INVITE_LINK + token

/** The token of an invite link, or null for any other address. */
export function inviteToken(link: string): string | null {
  const at = link.indexOf('/join-chat#')
  const token = at < 0 ? '' : link.slice(at + '/join-chat#'.length)
  return /^[A-Za-z0-9_-]{16,128}$/.test(token) ? token : null
}

/** An admin adds the person who asked to join by a link: Lens opens their devices to the group's admins for this. */
export const addAsker = (client: BffClient, group: string, person: string) => addToGroup(client, group, [person])
