import { type AgentApproval, BffError, type BffClient, type Plan, type PlanItem, type PlanShown, type ThreadItem, type ThreadRequest } from '@talyvor/bff-client'

// plan-booking.ts — B69.34: book a plan or a part of it with one Face ID yes, in an agent's chat on the phone (talyvor-chat
// CHAT-DESIGN.md section 9, screen 12 from the request on, and section 10's change to it), as the web's B69.32 says it
// (talyvor-suite apps/web/src/areas/lens/PlanBooking.tsx), so both apps judge a request alike. A plan approval (Lens B69.9)
// is today's approval whose payee is the plan, and the plan it names, its items, their prices and the total come from
// Lens's approvals list, never from the agent's words. Approve is today's approval call, signed with this phone's key over
// Lens's challenge, whose statement names the plan, every item with its amount and currency, and the total. The card
// stands only while the plan is what was signed: a changed or added item, or a higher price, voids it. A part of a plan is
// today's booking approval (Lens B69.6), named by its item. With no protected service, a plan of travel or a stay with
// anything else is booked one part at a time.

/** The plan a request is for, when it is a plan approval (Lens files its payee as "plan:<id>"). */
export function planOfRequest(q: Pick<ThreadRequest, 'payee'>): string | null {
  const id = q.payee?.id ?? ''
  return id.startsWith('plan:') ? id.slice('plan:'.length) : null
}

/** The chosen and booked items of a plan: what its total counts. */
export function planLive(plan: Plan): PlanItem[] {
  return (plan.items ?? []).filter((i) => i.state === 'chosen' || i.state === 'booked')
}

/**
 * Whether a plan approval no longer stands for plan as Lens has it now: an item chosen since, one taken out or changed
 * (service, reference, kind or day), a price above the one signed, or another currency. Lens books nothing under it then
 * either (planCover); the card says so and offers no Approve.
 */
export function planVoided(shown: PlanShown, plan: Plan | undefined): boolean {
  if (!plan || plan.status === 'cancelled' || plan.id !== shown.plan_id) return true
  const live = planLive(plan)
  const signed = new Map((shown.items ?? []).map((s) => [s.item_id, s]))
  for (const it of live) {
    const s = signed.get(it.id)
    if (!s) {
      if (it.state === 'chosen') return true // chosen after the ask
      continue // booked before it: Lens left it out
    }
    if (s.service !== it.service || s.ref !== it.ref || s.kind !== it.kind || (s.day ?? '') !== (it.day ?? '')) return true
    const minor = it.price?.amount_minor ?? 0
    if (minor > s.amount_minor) return true
    if (minor > 0 && it.price?.currency !== shown.currency) return true
  }
  return (shown.items ?? []).some((s) => !live.some((it) => it.id === s.item_id))
}

/**
 * A part of a plan an approval is for, or null: Lens B69.6 files it to the merchant "merchant:<service>" named <service>,
 * with the memo "<amount> to book <title> at <service>". An agent's own payment can carry any memo, so the payee must be
 * exactly that merchant as well, and the card still names the payee it pays.
 */
export function partOfApproval(a: Pick<AgentApproval, 'memo' | 'plan' | 'agent_id' | 'payee'>, plans: readonly Plan[]): { plan: Plan; item: PlanItem } | null {
  if (a.plan || a.payee?.kind !== 'merchant' || !a.payee.name || a.payee.id !== `merchant:${a.payee.name}`) return null
  const m = /^\S+ \S+ to book (.+) at (.+)$/.exec(a.memo ?? '')
  if (!m || m[2] !== a.payee.name) return null
  const newest = plans.filter((p) => p.agent_id === a.agent_id).sort((x, y) => y.updated_at.localeCompare(x.updated_at))
  for (const plan of newest) {
    const item = planLive(plan).find((it) => it.title === m[1])
    if (item) return { plan, item }
  }
  return null
}

/** Whether a part's request no longer stands: its item was taken out, or its price is now above the amount asked. */
export function partVoided(item: PlanItem | undefined, asked: { minor: number; currency: string }): boolean {
  if (!item || (item.state !== 'chosen' && item.state !== 'booked')) return true
  const p = item.price
  return !!p && p.amount_minor > 0 && (p.currency !== asked.currency || p.amount_minor > asked.minor)
}

/** "3 bookings", "1 booking". */
export const bookings = (n: number) => `${n} ${n === 1 ? 'booking' : 'bookings'}`

/**
 * Declines a plan's or a part's request without a signature, as the design asks: no challenge, no Face ID. Lens takes a
 * decision only signed once the workspace holds a key (B19.16): when it refuses the unsigned decline for that, the caller
 * declines it as today's sheet does, signed.
 */
export async function declineUnsigned(client: BffClient, approvalID: string): Promise<'declined' | 'needs-signing'> {
  try {
    await client.deny(approvalID)
    return 'declined'
  } catch (err) {
    if (err instanceof BffError && err.status === 403) return 'needs-signing'
    throw err
  }
}

/** Travel, as Lens's package guard counts it (economy.travelKinds). */
const TRAVEL = new Set(['flights', 'trains', 'cars', 'car_hire', 'transfers'])

/** Whether a plan mixes travel or a stay with anything else: Lens books that in one go only through a protected service. */
export function needsProtection(plan: Plan): boolean {
  const live = planLive(plan)
  return live.length > 1 && live.some((i) => TRAVEL.has(i.kind) || i.kind === 'stays')
}

/** One part of a plan that can be booked alone. */
export interface PlanPart {
  key: 'stay' | 'travel' | 'rest'
  label: string
  items: PlanItem[]
  /** Its priced items' total in the plan's currency; null when none carries a price. */
  total: { minor: number; currency: string } | null
  booked: boolean
}

/** What the rest of a plan is called, by kind: "the tickets and the table". */
const REST_WORDS: Record<string, string> = { events: 'tickets', tables: 'table' }

/** A plan's parts: the stay, the travel, and the rest (events and tables), each with its price. */
export function planParts(plan: Plan): PlanPart[] {
  const live = planLive(plan)
  const groups: [PlanPart['key'], PlanItem[]][] = [
    ['stay', live.filter((i) => i.kind === 'stays')],
    ['travel', live.filter((i) => TRAVEL.has(i.kind))],
    ['rest', live.filter((i) => i.kind !== 'stays' && !TRAVEL.has(i.kind))],
  ]
  return groups
    .filter(([, items]) => items.length > 0)
    .map(([key, items]) => {
      const priced = items.filter((i) => i.price && i.price.amount_minor > 0)
      const currency = priced[0]?.price?.currency ?? ''
      const total = priced.length ? { minor: priced.filter((i) => i.price!.currency === currency).reduce((n, i) => n + i.price!.amount_minor, 0), currency } : null
      let label: string
      if (key === 'stay') label = 'The stay'
      else if (key === 'travel') label = items.every((i) => i.kind === 'flights') ? 'The flights' : 'The travel'
      else {
        const words = [...new Set(items.map((i) => REST_WORDS[i.kind] ?? 'rest'))].map((w) => `the ${w}`)
        const said = words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]
        label = said.charAt(0).toUpperCase() + said.slice(1)
      }
      return { key, label, items, total, booked: items.every((i) => i.state === 'booked') }
    })
}

/** Whether the thread holds a plan approval for plan, asked or decided. */
export function planAsked(items: readonly ThreadItem[], planId: string): boolean {
  return items.some((it) => (it.kind === 'request' || it.kind === 'decision') && !!it.request && planOfRequest(it.request) === planId)
}

/** Whether a plan is booked in part: some of it booked, some still the owner's to book. */
export function bookedInPart(plan: Plan): boolean {
  const live = planLive(plan)
  return plan.status !== 'booked' && live.some((i) => i.state === 'booked') && live.some((i) => i.state === 'chosen')
}
