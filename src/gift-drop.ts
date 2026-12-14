import { type BffClient, formatMinor, type GiftDrop, type GiftDropDraft } from '@talyvor/bff-client'

import { clock, dayWords } from './components/agent-thread'
import { signGiftDrop } from './keys'
import type { Line } from './person-chat'

// B68.46 — a gift drop in a group on the phone (Lens B68.42). From the group's money button: one total in a number of
// equal shares, signed once with Face ID over exactly the challenge Lens gives for this drop. Nothing moves until a share
// is claimed. The thread draws the drop as a card from Lens's record of it, never from the message: a message naming a
// drop Lens has no record of here, or one of another chat, is text. Claiming signs nothing: the claimer receives money.

/** How long a drop stays open: Lens takes at most 24 hours. */
export const GIFT_UNTIL = [
  { words: '1 hour', ms: 3_600_000 },
  { words: '6 hours', ms: 6 * 3_600_000 },
  // A minute short of the day, so a phone clock a little ahead of Lens's still drops within 24 hours.
  { words: '24 hours', ms: 24 * 3_600_000 - 60_000 },
] as const

/** When a drop opened now for `ms` closes, to the second as Lens keeps it. */
export const giftExpiry = (ms: number, now = Date.now()) => new Date(Math.floor((now + ms) / 1000) * 1000).toISOString().replace('.000Z', 'Z')

/** Each share of a total: rounded down, as Lens pays it. */
export const giftShare = (totalMinor: number, shares: number) => (shares > 0 ? Math.floor(totalMinor / shares) : 0)

/** The message's own words, read as text by a phone that can't draw the card: "Gift drop: €20.00 in 4 shares". */
export const giftWords = (d: Pick<GiftDropDraft, 'total_minor' | 'currency' | 'shares'>) =>
  `Gift drop: ${formatMinor(d.total_minor, d.currency)} in ${d.shares} ${d.shares === 1 ? 'share' : 'shares'}`

/** Until when, as the card says it: "until 18:40", "until 15 Dec 09:10". */
export function giftUntil(at: string, now = new Date()): string {
  const day = dayWords(at, now)
  return day === 'Today' ? `until ${clock(at)}` : `until ${day} ${clock(at)}`
}

/** Drops the gift: Lens's challenge for exactly this draft, signed on this phone after Face ID, then the drop with its
 * signature. null when approving on this phone is off. */
export async function dropGiftSigned(client: BffClient, group: string, draft: GiftDropDraft, reason: string): Promise<GiftDrop | null> {
  const assertion = await signGiftDrop(client, group, draft, reason)
  if (!assertion) return null
  return client.dropGift(group, draft, assertion)
}

/** The drop a line of `group` may draw as a card: Lens's record of it, in this chat, sent by whoever Lens says dropped
 * it. Anything else (no record, another chat's drop, a drop someone else made passed off as mine or theirs) is null, and
 * the line is drawn as its words. */
export function giftCard(record: GiftDrop | null | undefined, group: string, line: Pick<Line, 'from'>): GiftDrop | null {
  if (!record || record.group_id !== group) return null
  return record.mine === (line.from === 'me') ? record : null
}
