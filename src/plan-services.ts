import type { ChatRow, Plan, PlanItem, ThreadItem, ThreadPlanOption } from '@talyvor/bff-client'

import type { IconName } from './components/icon'
import { config } from './config'

// plan-services.ts — B69.30: Services and Plans, stage 1, in an agent's chat on the phone (talyvor-chat CHAT-DESIGN.md
// sections 9 and 10: screen 12 up to the plan card, 15 and 16), as the web's B69.27 and B69.29 say it
// (talyvor-suite apps/web/src/areas/lens/ThreadServices.tsx and PlanShare.tsx), so both apps say the same words. Every
// figure is Lens's: an option and the plan are drawn from Lens's records (B69.3), never from the agent's words.

/** The words under a strip of options (CHAT-DESIGN.md section 9, approved). */
export const STRIP_LINE = 'Cheapest first after your photo. No service pays to be shown first.'

/** At most this many options side by side in one strip. */
export const STRIP_MAX = 3

/** At most this many photos, PDFs and links in one message (Lens B69.5). */
export const ADDED_MAX = 4

/** The + sheet's first line and its locked last line (CHAT-DESIGN.md section 9, word for word). */
export const addFirstLine = (name: string) => `${name}’s service and the company that runs its AI see what you add here.`
export const addLastLine = (name: string) => `Never add a passport or a card here. Traveller details have their own locked place, and ${name} only sees “on file”.`

/** The line under "What the page shows" (CHAT-DESIGN.md section 10, word for word). */
export const NEVER_LINE = 'Never on the page: booking codes, tickets, payments and traveller details.'

/** Where the right price and terms come from (CHAT-DESIGN.md section 10, screen 15). */
export const THEIRS_LINE = 'Prices and terms are theirs. Talyvor adds nothing to the price'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "9 Dec". */
export const dayMonth = (at: string) => {
  const d = new Date(at)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** "10:01". */
export const clockAt = (at: string) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** A plan's day (YYYY-MM-DD) at noon, so no time zone moves it to the day before. */
const noon = (day: string) => new Date(`${day}T12:00:00`)

/** A day's label on the plan card: "FRI 11 DEC". */
export function dayLabel(day: string): string {
  const d = noon(day)
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`.toUpperCase()
}

/** The cancelling line on an option: "Free to cancel until 9 Dec", or "No refund" when its service gave no such day. */
export function cancelLine(it: PlanItem): string {
  return it.cancellable_until ? `Free to cancel until ${dayMonth(it.cancellable_until)}` : 'No refund'
}

/** Nights between a stay's from and to; 0 when it is not a stay or its service gave no dates. */
export function nights(it: PlanItem): number {
  if (it.kind !== 'stays' || !it.from || !it.to) return 0
  return Math.max(0, Math.round((new Date(it.to).getTime() - new Date(it.from).getTime()) / 86_400_000))
}

/** "2 nights, taxes and fees in", or "Taxes and fees in". */
export function stayLine(it: PlanItem): string {
  const n = nights(it)
  return n > 0 ? `${n} ${n === 1 ? 'night' : 'nights'}, taxes and fees in` : 'Taxes and fees in'
}

/** An item's tile on the plan card and in a picture's place. */
export const KIND_ICON: Record<string, IconName> = { stays: 'bed', flights: 'plane', events: 'ticket', tables: 'fork' }

/** Cheapest first; an option its service gave no full price for ("Pay there") after every priced one. */
export function cheapestFirst(options: readonly ThreadPlanOption[]): ThreadPlanOption[] {
  return [...options].sort((a, b) => {
    const pa = a.item.price?.amount_minor ?? Infinity
    const pb = b.item.price?.amount_minor ?? Infinity
    return pa === pb ? 0 : pa < pb ? -1 : 1
  })
}

/** An item of the thread, or options the agent added one after another to the same plan, as one strip. */
export type ServicesPiece = { kind: 'item'; item: ThreadItem } | { kind: 'strip'; strip: ThreadPlanOption[] }

/** Options added one after another to the same plan become strips of at most STRIP_MAX, where the first of them was
 * added; an option whose item was added again shows once, as Lens has it now. Every other item stays as it is. */
export function stripPieces(items: readonly ThreadItem[]): ServicesPiece[] {
  const out: ServicesPiece[] = []
  for (const item of items) {
    const o = item.kind === 'option' ? item.option : undefined
    if (!o) {
      out.push({ kind: 'item', item })
      continue
    }
    const last = out.at(-1)
    if (last?.kind === 'strip' && last.strip.length < STRIP_MAX && last.strip[0].plan_id === o.plan_id) last.strip.push(o)
    else out.push({ kind: 'strip', strip: [o] })
  }
  return out
}

/** The earliest time a chosen item's price is held until, or null. */
export function holdsUntil(items: readonly PlanItem[]): string | null {
  const times = items.map((i) => i.holds_until).filter((t): t is string => !!t)
  return times.length ? times.reduce((a, b) => (new Date(b) < new Date(a) ? b : a)) : null
}

/** "Fri 11 to Sun 13 December" as the plan's dates, or one day. */
export function planDates(days: readonly string[]): string {
  if (!days.length) return ''
  const first = noon(days[0])
  const last = noon(days[days.length - 1])
  if (days.length === 1 || days[0] === days[days.length - 1]) return dayMonth(days[0])
  const sameMonth = days[0].slice(0, 7) === days[days.length - 1].slice(0, 7)
  const start = sameMonth ? `${DAYS[first.getDay()]} ${first.getDate()}` : `${first.getDate()} ${MONTHS[first.getMonth()]}`
  return `${start} to ${DAYS[last.getDay()]} ${last.getDate()} ${MONTHS[last.getMonth()]}`
}

/** The plan's dates and people under its title: "Fri 11 to Sun 13 Dec · 2 people". */
export function planSub(plan: Plan): string {
  const who = plan.people > 1 ? `${plan.people} people` : ''
  return [planDates(plan.days ?? []), who].filter(Boolean).join(' · ')
}

/** The chosen items of a plan, by day: days in order, an item with no day last. A booked item stays, saying so (B69.34). */
export function chosenByDay(plan: Plan): { day: string; items: PlanItem[] }[] {
  const by = new Map<string, PlanItem[]>()
  for (const it of (plan.items ?? []).filter((i) => i.state === 'chosen' || i.state === 'booked')) by.set(it.day ?? '', [...(by.get(it.day ?? '') ?? []), it])
  return [...by.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b))).map((day) => ({ day, items: by.get(day) ?? [] }))
}

/** Items of the same plan and kind an option can be compared with. */
export function compareWith(plan: Plan | undefined | null, it: PlanItem): PlanItem[] {
  return (plan?.items ?? []).filter((x) => x.id !== it.id && x.kind === it.kind)
}

/** The later of two free-cancelling days is the better one; "" when neither can be cancelled for a refund, or both alike. */
export function betterCancelling(a: PlanItem, b: PlanItem): 'a' | 'b' | '' {
  const ta = a.cancellable_until ? new Date(a.cancellable_until).getTime() : -Infinity
  const tb = b.cancellable_until ? new Date(b.cancellable_until).getTime() : -Infinity
  return ta === tb ? '' : ta > tb ? 'a' : 'b'
}

/** The link a person outside Talyvor opens: the app's own address, as the web's (suite B69.29). */
export const planLink = (token: string) => `${config.bffUrl}/plan/${encodeURIComponent(token)}`

/** "4 items" under the plan's title in the share sheet's preview. */
export const itemsLine = (n: number) => `${n} item${n === 1 ? '' : 's'}`

/** A chat list row says "Plan ready: [title]" for an agent whose newest news is a plan it made with something in it, not
 * cancelled. A row with a request waiting keeps "Needs your yes" (as the web's withPlans, suite B69.27). B69.34: a booked
 * plan says "Booked: [title]" with the ticket mark, and one booked part by part "Booked in part: [title]" (suite B69.32). */
export function withPlans(rows: readonly ChatRow[], plans: readonly Plan[]): ChatRow[] {
  const newest = new Map<string, Plan>()
  for (const p of plans) {
    const had = newest.get(p.agent_id)
    if (!had || p.updated_at > had.updated_at) newest.set(p.agent_id, p)
  }
  return rows.map((r) => {
    const p = r.kind === 'agent' ? newest.get(r.id) : undefined
    if (!p || r.line === 'request' || !(p.items ?? []).length || p.status === 'cancelled') return r
    if (r.at && new Date(p.updated_at) < new Date(r.at)) return r
    if (p.status === 'booked') return { ...r, line: 'booked' as const, preview: `Booked: ${p.title}`, at: p.updated_at }
    if ((p.items ?? []).some((i) => i.state === 'booked')) return { ...r, line: 'booked' as const, preview: `Booked in part: ${p.title}`, at: p.updated_at }
    return { ...r, line: 'plan' as const, preview: `Plan ready: ${p.title}`, at: p.updated_at }
  })
}

// A photo's bytes leave the phone without where and when it was taken: EXIF, GPS, XMP and IPTC, and comments.
const JPEG_DROPS = new Set([0xe1, 0xed, 0xfe]) // APP1 (EXIF, GPS, XMP), APP13 (IPTC), COM
const PNG_DROPS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME'])

/** A JPEG's or PNG's bytes without the parts that carry where and when it was taken; the picture itself is untouched.
 * Any other bytes come back as they are, and Lens strips them on arrival (B69.5). */
export function withoutMetadata(b: Uint8Array): Uint8Array<ArrayBuffer> {
  if (b[0] === 0xff && b[1] === 0xd8) {
    const out: number[] = [0xff, 0xd8]
    let i = 2
    while (i + 4 <= b.length && b[i] === 0xff) {
      const m = b[i + 1]
      if (m === 0xda) break // the picture's own data runs from here to the end
      const len = (b[i + 2] << 8) | b[i + 3]
      if (!JPEG_DROPS.has(m)) for (let k = i; k < i + 2 + len && k < b.length; k++) out.push(b[k])
      i += 2 + len
    }
    const rest = b.subarray(i)
    const kept = new Uint8Array(out.length + rest.length)
    kept.set(out)
    kept.set(rest, out.length)
    return kept
  }
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const parts: Uint8Array[] = [b.subarray(0, 8)]
    let i = 8
    while (i + 12 <= b.length) {
      const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
      const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7])
      const end = Math.min(b.length, i + 12 + len)
      if (!PNG_DROPS.has(type)) parts.push(b.subarray(i, end))
      i = end
    }
    const kept = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of parts) {
      kept.set(p, at)
      at += p.length
    }
    return kept
  }
  return new Uint8Array(b)
}
