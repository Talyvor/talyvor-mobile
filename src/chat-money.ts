import type { BffClient, DeviceAssertion, MoneyStatementLine, PersonPayment, PersonPaymentRequest } from '@talyvor/bff-client'

import { signPersonPayment } from './keys'
import type { Line, Said } from './person-chat'

// B68.31 — money in a chat with a person (CHAT-DESIGN.md section 8, screen 5). Send is today's pay-a-person (B61.32 and
// B61.33): the same request, signed over Lens's challenge after Face ID, and the chat is told only the payment's money
// entry. A payment's card is drawn from Lens's record of it: the line on one of this person's own account statements.
// A message naming a payment Lens has no record of, or one going the wrong way, stays text. Request and Split are
// messages: no money moves and nothing is signed.

/** Lens's record of a payment in the chat: its statement line and the account it is on. */
export type PaidRecord = { line: MoneyStatementLine; account: string; currency: string }

const DAY = 86_400_000
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10)

/** The payments the chat names, found on this person's own statements. A payment is found only as a payment to a
 * person, and only going the way its line says: out of an account of mine when I sent it, into one when they did. */
export async function paymentRecords(client: BffClient, lines: readonly Line[]): Promise<Record<string, PaidRecord>> {
  const paid = lines.filter((l): l is Line & { said: Extract<Said, { t: 'paid' }> } => l.said.t === 'paid' && l.from !== 'talyvor')
  if (!paid.length) return {}
  const accounts = ((await client.moneyAccounts()).accounts ?? []).filter((a) => a.purpose === 'company')
  // A payment is on the statement of the day it was made: the message's day, one either side.
  const days = [...new Set(paid.map((l) => ymd(Date.parse(l.at))))]
  const found = new Map<string, PaidRecord>()
  for (const a of accounts)
    for (const day of days) {
      const t = Date.parse(day)
      const st = await client.accountStatement(a.id, ymd(t - DAY), ymd(t + 2 * DAY))
      for (const line of st.lines ?? []) if (line.kind === 'person_payment') found.set(`${line.entry_id}:${line.amount_minor < 0 ? 'out' : 'in'}`, { line, account: a.id, currency: st.currency || a.currency })
    }
  // A payment is drawn once: the first line naming it. Another line naming it again is shown as its words.
  const out: Record<string, PaidRecord> = {}
  const drawn = new Set<string>()
  for (const l of paid) {
    const r = found.get(`${l.said.entry}:${l.from === 'me' ? 'out' : 'in'}`)
    if (r && !drawn.has(l.said.entry)) {
      drawn.add(l.said.entry)
      out[l.key] = r
    }
  }
  return out
}

/** Pays the person exactly as pay-a-person does: Lens's challenge for this payment, signed on this phone after Face ID,
 * then the payment with its signature. null when approving on this phone is off. */
export async function payPersonSigned(client: BffClient, payment: PersonPaymentRequest, reason: string): Promise<PersonPayment | null> {
  const assertion: DeviceAssertion | null = await signPersonPayment(client, payment, reason)
  if (!assertion) return null
  return client.payPerson(payment, assertion)
}

/** Where each request in the chat stands: Paid once a payment Lens has a record of names it, for its amount in its
 * currency, made after it was asked; Declined once the one asked says no; else Waiting. Only the one asked can pay or
 * decline a request, and one payment settles one request. */
export function askStates(lines: readonly Line[], records: Record<string, PaidRecord>): Record<string, 'wait' | 'paid' | 'declined'> {
  // Maps, never objects: an id comes from the other person's message and may be any name.
  const asked = new Map<string, { by: Line['from']; at: string; said: Extract<Said, { t: 'ask' }> }>()
  const out = new Map<string, 'wait' | 'paid' | 'declined'>()
  const drawn = new Map(Object.entries(records))
  for (const l of lines) {
    const s = l.said
    if (s.t === 'ask' && l.from !== 'talyvor' && !asked.has(s.id)) {
      asked.set(s.id, { by: l.from, at: l.at, said: s })
      out.set(s.id, 'wait')
      continue
    }
    const a = (s.t === 'paid' || s.t === 'decline') && s.ask ? asked.get(s.ask) : undefined
    if (!a || a.by === l.from || out.get(a.said.id) !== 'wait') continue
    if (s.t === 'decline') out.set(a.said.id, 'declined')
    const r = drawn.get(l.key)
    if (s.t === 'paid' && r && Math.abs(r.line.amount_minor) === a.said.amount_minor && r.currency === a.said.currency && Date.parse(r.line.at) >= Date.parse(a.at)) out.set(a.said.id, 'paid')
  }
  return Object.fromEntries(out)
}
