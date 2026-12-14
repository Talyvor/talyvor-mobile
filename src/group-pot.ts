import { BffError, type BffClient, formatMinor, type PersonPayment, type RoomDetail, type RoomPotAdd, type RoomPotShare, type RoomPotView } from '@talyvor/bff-client'

import { signPotAdd } from './keys'
import { firstName } from './components/person-thread'

// B68.44 — a group's pot on the phone (CHAT-DESIGN.md section 8, screen 6). The pot is its Room's wallet (Lens B68.41):
// the room whose encrypted group is this chat. Add to the pot is today's pay-a-person, signed on this phone after Face ID
// over Lens's challenge for exactly this add; Pay from the pot is the wallet's own payment under its rules; Split a cost
// is a message and moves nothing. A move of the pot is a centred line drawn from Lens's record of it.

/** The Room of each group read so far, by group id: a group's room never changes once it has one. */
const rooms = new Map<string, string>()

/** The Room whose encrypted group is `group`, as one of its members reads it; null while the group has none. A room
 * opened for a group is private, so only the private rooms this workspace is in are read. */
export async function groupRoom(client: BffClient, group: string): Promise<RoomDetail | null> {
  const known = rooms.get(group)
  if (known) return client.room(known)
  for (const r of await client.joinedRooms()) {
    if (r.visibility !== 'private') continue
    const room = await client.room(r.id).catch(() => null)
    if (room?.chat_group_id) rooms.set(room.chat_group_id, room.id)
    if (room?.chat_group_id === group) return room
  }
  return null
}

/** Forgets the rooms read, for a test. */
export const forgetGroupRooms = () => rooms.clear()

/** A group's pot and its Room; null while the group has no pot. */
export type GroupPot = { room: RoomDetail; view: RoomPotView }

export async function readGroupPot(client: BffClient, group: string): Promise<GroupPot | null> {
  const room = await groupRoom(client, group)
  if (!room) return null
  try {
    return { room, view: await client.roomPot(room.id) }
  } catch (err) {
    if (err instanceof BffError && err.status === 404) return null
    throw err
  }
}

/** What the pot holds, all of it: Lens never shows anyone's balance, only the pot's. */
export const potHeld = (v: Pick<RoomPotView, 'held'>) => (v.held?.test_minor ?? 0) + (v.held?.live_minor ?? 0)

/** Why this member can't pay from the pot, in Lens's own words (rooms.whyNotSpend), or "" when they can. Lens decides
 * again on every payment; this only greys the choice and says why. */
export function whyNotPay(room: RoomDetail): string {
  const me = room.me
  if (!me) return 'You are not in this group’s room.'
  if (room.status === 'closed') return 'This room is closed, so its budget is not spent.'
  if (room.status === 'locked') return 'Talyvor has locked this room: it is read-only until it is unlocked.'
  if (me.role === 'owner') return ''
  if (room.terms?.spend_policy !== 'members_with_spend') return 'Only the room’s owner spends its budget.'
  if (!me.may_spend) return 'The room’s owner has not let you spend its budget. Ask the owner or an editor.'
  return ''
}

/** Why nothing is added to the pot now (Lens rooms.Pot.WhyNotAdd), or "". */
export function whyNotAdd(g: GroupPot): string {
  if (g.view.pot.closed_at) return 'This pot was returned and closed, so it takes nothing more.'
  if (g.room.status && g.room.status !== 'open') return `This room is ${g.room.status}, so its pot takes nothing more.`
  return ''
}

/** A cost split by the shares agreed up front: equal between the room's members, or each member's set share. Each part
 * rounds down and what that leaves goes a minor unit at a time to the first members, so the parts add up to the cost. */
export function splitCost(costMinor: number, g: GroupPot): { who: string; minor: number }[] {
  const members = g.room.members ?? []
  if (!members.length || costMinor <= 0) return []
  const set = g.view.pot.split === 'set' ? (g.view.pot.shares ?? {}) : null
  const weights = members.map((m) => (set ? (set[m.workspace_id] ?? 0) : 1))
  const total = weights.reduce((a, b) => a + b, 0)
  if (!total) return []
  const parts = weights.map((w) => Math.floor((costMinor * w) / total))
  let left = costMinor - parts.reduce((a, b) => a + b, 0)
  for (let i = 0; left > 0; i = (i + 1) % parts.length) {
    if (!weights[i]) continue
    parts[i]! += 1
    left -= 1
  }
  return members.flatMap((m, i) => (weights[i] ? [{ who: m.workspace_id === g.room.me?.workspace_id ? 'You' : m.workspace_name, minor: parts[i]! }] : []))
}

/** The split as the message the group reads: "Split €412.00 for the flat by the shares agreed up front: You €137.34, …" */
export function splitWords(costMinor: number, currency: string, what: string, parts: readonly { who: string; minor: number }[]): string {
  const each = parts.map((p) => `${p.who} ${formatMinor(p.minor, currency)}`).join(', ')
  return `Split ${formatMinor(costMinor, currency)}${what ? ` for ${what}` : ''} by the shares agreed up front: ${each}`
}

/** One move of the pot as a centred line, from Lens's record: "Dana added €400.00 to the pot". */
export function moveWords(s: RoomPotShare): string {
  const who = s.mine ? 'You' : firstName(s.payer || 'Someone')
  const amount = formatMinor(s.amount_minor, s.currency)
  return s.kind === 'return' ? `${who} got back ${amount} from the pot` : `${who} added ${amount} to the pot`
}

/** Adds to the pot exactly as pay-a-person pays: Lens's challenge for this add, signed on this phone after Face ID, then
 * the add with its signature. null when approving on this phone is off. */
export async function addToPotSigned(client: BffClient, roomId: string, add: RoomPotAdd, reason: string): Promise<PersonPayment | null> {
  const assertion = await signPotAdd(client, roomId, add, reason)
  if (!assertion) return null
  return (await client.addToRoomPot(roomId, add, assertion)).payment
}
