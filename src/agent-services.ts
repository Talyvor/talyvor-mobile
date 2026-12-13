import { agentCurrency, BffError, type Agent, type AgentService, type BffClient, type ServiceGrant, type ServiceProvider } from '@talyvor/bff-client'

import { biometricName, keyGone, keyGoneText, phoneKey, signWithThisPhone } from './keys'

// B69.31 — connect a service and "Its services", on the phone (talyvor-chat CHAT-DESIGN.md section 10, screen 14; Lens
// B69.1), as the web's B69.28. Anything wider than what the agent holds at a service (a first connection, Book, a higher
// limit) is signed with this phone's key over Lens's challenge for exactly that grant, as today's approval is signed; it is
// never sent unsigned. A narrower one and Disconnect apply at once. Nothing here moves money.

/** A service's door, in the design's words. */
export const DOOR_WORDS: Record<string, string> = {
  talyvor: 'Through Talyvor',
  own_account: 'Your own account there',
  business: 'A business on Talyvor',
}

/** A service's kind, in words. */
export const KIND_WORDS: Record<string, string> = {
  stays: 'Stays',
  flights: 'Flights',
  events: 'Events and tickets',
  tables: 'Restaurant tables',
}

/** The abilities an owner can give today, in the sheet's order with the design's words: search and book (Lens's
 * serviceAbilitiesNow). Change a booking and Cancel a booking join when Lens opens them; until then they are not shown. */
export const ABILITIES: readonly { key: string; title: string; sub: string }[] = [
  { key: 'search', title: 'Search', sub: 'Find places, times and prices' },
  { key: 'book', title: 'Book', sub: 'Inside the limit below, or after your yes' },
]

/** "The most for one booking": the three amounts the sheet offers, in minor units of the agent's currency. */
export const LIMITS = [10_000, 30_000, 60_000] as const

/** What a new connection starts at. */
export const LIMIT_FIRST = 30_000

/** The currency a connection's limit is in: the agent's own when Lens takes it for a limit (GBP, EUR or USD), else USD. */
export function serviceCurrency(agent: Pick<Agent, 'wallet_kind' | 'fiat_currency'>): string {
  const c = agentCurrency(agent)
  return c === 'GBP' || c === 'EUR' || c === 'USD' ? c : 'USD'
}

export type ServiceChip = 'Search and book' | 'Search only' | 'Connect' | 'Not yet'

/** The chip on a service's row: what the agent holds there, or what the owner can do. */
export function serviceChip(p: ServiceProvider, c: AgentService | null | undefined): ServiceChip {
  if (p.status !== 'live') return 'Not yet'
  if (!c) return 'Connect'
  return c.abilities.includes('book') ? 'Search and book' : 'Search only'
}

/** Its kind and its door: "Flights · Through Talyvor". */
export const serviceSub = (p: ServiceProvider) => [KIND_WORDS[p.kind], DOOR_WORDS[p.door]].filter(Boolean).join(' · ')

/** A service's initials, for its tile. */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

/** Whether g gives more than c: a first connection, a new ability, a higher limit or another currency (as Lens judges). */
export function widens(c: AgentService | null | undefined, g: ServiceGrant): boolean {
  if (!c || c.currency !== g.currency || g.limit_minor > c.limit_minor) return true
  return g.abilities.some((a) => !c.abilities.includes(a))
}

/** Refused here, before anything was sent: a wider change and no key on this phone to sign it. */
export class NeedsPhoneKey extends Error {}

/**
 * Connects, widens or narrows one service of an agent. A change wider than what it holds there asks Lens for the
 * challenge naming exactly that grant and signs it with this phone's key after Face ID or a fingerprint, as an approval
 * is signed; with no key here for this workspace nothing is sent. A narrower change sends at once, unsigned.
 */
export async function changeService(client: BffClient, agent: Pick<Agent, 'id' | 'name'>, p: ServiceProvider, current: AgentService | null, g: ServiceGrant): Promise<AgentService> {
  if (!widens(current, g)) return client.connectService(agent.id, p.id, g)
  const key = await phoneKey(client)
  if (!key?.here) throw new NeedsPhoneKey(key ? `Approving with ${biometricName} is off for this workspace.` : `Turn on Approve with ${biometricName} on this phone first.`)
  const { challenge } = await client.serviceChallenge(agent.id, p.id, g)
  const assertion = await signWithThisPhone(client, challenge, current ? `Give ${agent.name} more at ${p.name}` : `Connect ${p.name} for ${agent.name}`)
  return client.connectService(agent.id, p.id, g, assertion)
}

/** Why a change to a service did not go through, in words; Lens's own sentence is never shown. */
export function serviceRefusal(err: unknown): string {
  if (err instanceof NeedsPhoneKey) return `${err.message} Nothing changed.`
  if (keyGone(err)) return keyGoneText
  if (err instanceof BffError && err.status === 401) return 'Nothing changed. Sign in again, then try once more.'
  if (err instanceof BffError && err.status === 403) return `Sign this with ${biometricName} on this phone, or with your passkey on the web. Nothing changed.`
  if (err instanceof BffError) return 'Nothing changed. You can try again.'
  return 'Cancelled. Nothing changed.'
}
