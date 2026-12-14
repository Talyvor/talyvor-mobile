import { type Agent, type AgentApproval, BffError, type ChatMoney, formatLXC, formatMinor, type Plan, type ThreadBy, type ThreadItem, type ThreadMessage, type ThreadPlanOption, type ThreadReceipt, type ThreadRequest, refusalText } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react'
import { Text, TextInput, View } from 'react-native'

import { useAccount } from '../account'
import { chatWhen, onDay } from '../activity'
import { biometricName } from '../keys'
import { bookings, declineUnsigned, needsProtection, partOfApproval, partVoided, planAsked, planLive, planOfRequest, planVoided } from '../plan-booking'
import { clockAt, holdsUntil, STRIP_MAX } from '../plan-services'
import { useSession } from '../session'
import { play } from '../sound'
import { fonts, useTheme } from '../theme'
import { HeldReason } from './account-held'
import { ServiceCard } from './agent-services'
import { decideApproval, type DecideResult, expiresWords, Facts, type Fact, isCardCheck, subject, verb, WAITING_FOR_SECOND } from './approval-card'
import { Face } from './face'
import { HOME_MONEY } from './home'
import { Icon, type IconName } from './icon'
import { Money } from './money'
import { MoneyLabel } from './money-label'
import { BottomSheet } from './pay-sheet'
import { TripProtectionCard } from './plan-booking'
import { Press } from './press'
import { QuestionsBlock } from './thread-questions'
import { type Added, AddedRow, Attachments, OptionStrip, PlanCard } from './thread-services'
import { Body, Button } from './ui'

// B68.16 — a chat with an agent, screen 2 of Talyvor Chat on the phone (CHAT-DESIGN.md section 3, as the web's B68.9): the
// header, the first line, the agent's thread from Lens's own records (B68.4), and the composer with its money button.
// What the owner and the agent write are bubbles; a request, a decision and a receipt are solid cards Talyvor draws, so
// money is never a bubble. B68.17: a request that waits is the request card, decided through today's approval sheet's own
// code (decideApproval); one whose approval this phone could not read is one "Needs your yes" row that opens that sheet.
// B69.30: the options an agent found (a strip of at most three, cheapest first) and the plan it made are solid cards from
// Lens's records (thread-services.tsx); a message carries its photos, PDFs and links; the + adds them. B69.46: the agent's
// questions are a glass block answered one tap each, kept as a record (thread-questions.tsx). B69.34: a request to book a
// plan or a part of it is the same card with the plan's words, read from Lens's approval and plans (plan-booking.ts);
// Approve is today's signed approval, a changed plan voids it, and Decline goes unsigned.

/** How often, and how many times, the thread is read again after a message, for the agent's answer. */
export const REPLY_POLL_MS = 3000
export const REPLY_POLLS = 10

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The first thing in every agent's chat, before anything said in it (section 4's approved words). */
export const firstLine = (name: string) => `${name} is an AI agent. Talyvor's agent service and the company that runs its AI read what you write here.`

/** An amount from the thread: minor units of its currency, or µLXC written in dollars at the peg. */
export function amountText(m: ChatMoney, peg: number | null): string {
  return m.currency === 'LXC' ? formatLXC(m.minor, peg) : formatMinor(m.minor, m.currency)
}

/** The day pill's words: "Today", then the date. */
export function dayWords(at: string, now = new Date()): string {
  const d = new Date(at)
  return d.toDateString() === now.toDateString() ? 'Today' : `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** When a card's payment was made: "today at 14:05", "Yesterday at 11:47", "12 Nov at 14:05". */
export function cardWhen(at: string, now = new Date()): string {
  const day = chatWhen(at, now)
  return `${day.includes(':') ? 'today' : day} at ${clock(at)}`
}

export const clock = (at: string) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** A currency's sign for the money button, in display type; a currency with none is its code. */
export function currencySign(currency: string | null): string {
  return ({ USD: '$', EUR: '€', GBP: '£', USDC: '$' } as Record<string, string>)[currency ?? 'USD'] ?? currency ?? '$'
}

/** What paid a receipt, as its card names it. */
const RAIL: Record<string, string> = { card: 'Card', account: 'Bank transfer', lxc: 'Talyvor balance', marketplace_bill: 'Monthly bill' }

/** Who decided, in Talyvor's words. */
function decidedBy(by: ThreadBy | null | undefined): string {
  if (by?.kind === 'role' && by.role) return `your ${by.role.replace(/_/g, ' ')}`
  if (by?.kind === 'agent') return 'an approver agent'
  return 'you'
}

/** One thing the thread draws: the first line, a day pill, one of Lens's items, or (B69.30) options the agent added one
 * after another to the same plan, as one strip. */
export type ThreadPiece = { kind: 'first' } | { kind: 'day'; words: string } | { kind: 'item'; item: ThreadItem } | { kind: 'strip'; strip: ThreadPlanOption[] }

/** The thread as it is drawn: the first line always first, then the items oldest first with a day pill before each day.
 * Options one after another to the same plan make one strip of at most STRIP_MAX, where the first was added. */
export function threadPieces(items: readonly ThreadItem[], now = new Date()): ThreadPiece[] {
  const out: ThreadPiece[] = [{ kind: 'first' }]
  let day = ''
  for (const item of [...items].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())) {
    const words = dayWords(item.at, now)
    if (words !== day) out.push({ kind: 'day', words })
    day = words
    const o = item.kind === 'option' ? item.option : undefined
    const last = out.at(-1)
    if (!o) out.push({ kind: 'item', item })
    else if (last?.kind === 'strip' && last.strip.length < STRIP_MAX && last.strip[0].plan_id === o.plan_id) last.strip.push(o)
    else out.push({ kind: 'strip', strip: [o] })
  }
  return out
}

/** The header: back, then one button holding the face, the name, the AI agent label and "[job] · [balance]", which opens
 * the agent's page, and the Sandbox label. */
export function ThreadHeader({ agent, paused, held }: { agent: Agent; paused: boolean; held: { currency: string; minor: number }[] }) {
  const { c } = useTheme()
  const job = paused ? 'Paused' : 'Your agent'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 56 }}>
      <Press kind="round" accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ width: 36, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="back" size={22} color={c.ink} />
      </Press>
      <Press
        kind="row"
        accessibilityRole="link"
        accessibilityLabel={`${agent.name}, AI agent, ${job}, open its card`}
        onPress={() => router.push({ pathname: '/agent-card/[id]', params: { id: agent.id } })}
        style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Face agent={agent} state={paused ? 'asleep' : 'happy'} size={40} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.display, fontSize: 18, color: c.ink }}>
              {agent.name}
            </Text>
            <View testID="thread-ai-label" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 20, paddingHorizontal: 7, borderRadius: 10, backgroundColor: c.cloud, boxShadow: `inset 0 0 0 1px ${c.frostLine}` }}>
              <Icon name="agents" size={13} color={c.ink2} />
              <Text style={{ fontFamily: fonts.uiMedium, fontSize: 11.5, color: c.ink2 }}>AI agent</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
              {`${job} ·`}
            </Text>
            {held.length === 0 ? <Money minor={0} currency={agent.fiat_currency || 'USD'} size={14} tone={c.ink2} /> : held.slice(0, 1).map((h) => <Money key={h.currency} minor={h.minor} currency={h.currency} size={14} tone={c.ink2} countUp />)}
          </View>
        </View>
      </Press>
      <MoneyLabel capability={HOME_MONEY} />
    </View>
  )
}

/** The first line: centred glass with an eye, always first. */
function FirstLine({ name }: { name: string }) {
  const { c } = useTheme()
  return (
    <View testID="thread-first-line" style={{ alignSelf: 'center', maxWidth: 320, flexDirection: 'row', gap: 8, alignItems: 'flex-start', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      <Icon name="shield" size={16} color={c.ink2} />
      <Text style={{ flexShrink: 1, fontFamily: fonts.ui, fontSize: 12.5, lineHeight: 17, color: c.ink2, textAlign: 'center' }}>{firstLine(name)}</Text>
    </View>
  )
}

export function DayPill({ words }: { words: string }) {
  const { c } = useTheme()
  return (
    <View style={{ alignSelf: 'center', borderRadius: 14, paddingVertical: 5, paddingHorizontal: 12, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      <Text style={{ fontFamily: fonts.uiMedium, fontSize: 12, color: c.ink2 }}>{words}</Text>
    </View>
  )
}

/** What the owner wrote (ink, right) or the agent wrote (glass, left): a bubble, never money. */
function Bubble({ m, agentId }: { m: ThreadMessage; agentId: string }) {
  const { c } = useTheme()
  const mine = m.author === 'owner'
  return (
    <View testID={mine ? 'thread-bubble-owner' : 'thread-bubble-agent'} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '84%', gap: 4 }}>
      <View
        style={{
          backgroundColor: mine ? c.ink : c.card,
          boxShadow: mine ? undefined : `inset 0 0 0 1px ${c.frostLine === 'transparent' ? c.hairline : c.frostLine}`,
          borderRadius: 20,
          [mine ? 'borderBottomRightRadius' : 'borderBottomLeftRadius']: 6,
          paddingHorizontal: 14,
          paddingTop: 10,
          paddingBottom: 8,
          gap: 2,
        }}>
        {m.attachments?.length ? <Attachments agentId={agentId} list={m.attachments} mine={mine} /> : null}
        {m.body ? <Text style={{ fontFamily: fonts.ui, fontSize: 15.5, lineHeight: 21, color: mine ? c.page : c.ink }}>{m.body}</Text> : null}
        <View style={{ flexDirection: 'row', alignSelf: 'flex-end', alignItems: 'center', gap: 3 }}>
          <Text style={{ fontFamily: fonts.ui, fontSize: 11.5, color: mine ? c.page : c.ink3, opacity: mine ? 0.7 : 1, fontVariant: ['tabular-nums'] }}>{clock(m.created_at)}</Text>
          {mine ? (
            <View style={{ flexDirection: 'row', opacity: 0.7 }}>
              <Icon name="check" size={12} color={c.page} />
              <View style={{ marginLeft: -7 }}>
                <Icon name="check" size={12} color={c.page} />
              </View>
            </View>
          ) : null}
        </View>
      </View>
      {mine && m.stopped ? <Text style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2, textAlign: 'right' }}>{m.stopped}</Text> : null}
    </View>
  )
}

/** A solid card Talyvor draws from its own records. */
export function Solid({ children, width, testID }: { children: ReactNode; width: number; testID: string }) {
  const { c } = useTheme()
  return (
    <View testID={testID} style={{ alignSelf: 'flex-start', width, maxWidth: '100%', borderRadius: 22, padding: 16, gap: 4, backgroundColor: c.page, boxShadow: '0 1px 2px rgba(17,18,22,0.06), 0 10px 28px rgba(17,18,22,0.07)' }}>
      {children}
    </View>
  )
}

export function CardTop({ icon, words, chip, tone }: { icon: IconName; words: string; chip: string; tone: 'good' | 'bad' | 'plain' }) {
  const { c } = useTheme()
  const [bg, fg] = { good: [c.success50, c.success], bad: [c.danger50, c.danger], plain: [c.cloud2, c.ink2] }[tone]
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Icon name={icon} size={16} color={c.ink2} />
      <Text style={{ flex: 1, fontFamily: fonts.uiBold, fontSize: 12, letterSpacing: 0.6, color: c.ink2 }}>{words}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 24, paddingHorizontal: 9, borderRadius: 12, backgroundColor: bg }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }} />
        <Text style={{ fontFamily: fonts.uiBold, fontSize: 12, color: fg }}>{chip}</Text>
      </View>
    </View>
  )
}

/** Where a receipt's Open goes: an approved payment's approval, which shows the payment it let through and its proof, or
 * the agent's statement for one inside its rules. */
function openReceipt(agentId: string, r: ThreadReceipt) {
  if (r.approved && r.approval_id) return router.push({ pathname: '/approvals/[id]', params: { id: r.approval_id } })
  router.push({ pathname: '/activity', params: { agent: agentId } })
}

/** A receipt: RECEIPT and Paid, the amount, the payee, how and when, then whose yes let it through, and Open. */
function Receipt({ r, at, agent, peg }: { r: ThreadReceipt; at: string; agent: Agent; peg: number | null }) {
  const { c } = useTheme()
  const amount = amountText(r.amount, peg)
  const why = r.approved ? `Approved by ${decidedBy(r.by)}` : `Inside ${agent.name}’s rules`
  return (
    <Solid width={318} testID="thread-receipt">
      <CardTop icon="doc" words="RECEIPT" chip="Paid" tone="good" />
      <Text style={{ fontFamily: fonts.display, fontSize: 28, letterSpacing: -0.84, color: c.ink, fontVariant: ['tabular-nums'], marginTop: 4 }}>{amount}</Text>
      <Text numberOfLines={1} style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink2 }}>
        to <Text style={{ fontFamily: fonts.uiBold, color: c.ink }}>{r.payee.name || 'a payee'}</Text>
      </Text>
      <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3 }}>{`${RAIL[r.rail] ?? 'Payment'} · ${cardWhen(at)}`}</Text>
      <View style={{ borderTopWidth: 1, borderStyle: 'dashed', borderColor: c.line, marginTop: 8, paddingTop: 10, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="check" size={16} color={c.ink2} />
        <Text style={{ flex: 1, fontFamily: fonts.uiMedium, fontSize: 13.5, color: c.ink2 }}>{why}</Text>
        <Press kind="row" accessibilityRole="link" accessibilityLabel={`Open the payment of ${amount} to ${r.payee.name}`} hitSlop={8} onPress={() => openReceipt(agent.id, r)} style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <Text style={{ fontFamily: fonts.uiBold, fontSize: 14, color: c.ink }}>Open</Text>
          <Icon name="chev" size={16} color={c.ink} />
        </Press>
      </View>
    </Solid>
  )
}

/** A decided request, kept where it was asked: who decided and what it was for (B69.34: a plan's, the plan's title). */
function Decision({ q, peg, plans }: { q: ThreadRequest; peg: number | null; plans?: readonly Plan[] }) {
  const { c } = useTheme()
  const amount = amountText(q.amount, peg)
  const planId = planOfRequest(q)
  const title = planId ? plans?.find((p) => p.id === planId)?.title : undefined
  const to = title ? ` to ${title}` : q.payee?.name ? ` to ${q.payee.name}` : q.model ? ` for ${q.model}` : ''
  const [words, chip, tone, line] =
    q.outcome === 'approved'
      ? [`APPROVED BY ${decidedBy(q.by).toUpperCase()}`, 'Approved', 'good' as const, q.decided_at ? `${amount}${to} · ${onDay(q.decided_at)}` : `${amount}${to}`]
      : q.outcome === 'declined'
        ? [`DECLINED BY ${decidedBy(q.by).toUpperCase()}`, 'Declined', 'bad' as const, q.decided_at ? `${amount}${to} · ${onDay(q.decided_at)}. Nothing was sent` : `${amount}${to}. Nothing was sent`]
        : ['NOBODY ANSWERED IN TIME', 'Expired', 'plain' as const, `${amount}${to}. Nothing was sent`]
  return (
    <Solid width={318} testID="thread-decision">
      <CardTop icon={q.outcome === 'approved' ? 'check' : 'x'} words={words} chip={chip} tone={tone} />
      <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2, fontVariant: ['tabular-nums'] }}>{line}</Text>
    </Solid>
  )
}

/** A request whose approval this phone could not read: one row saying a yes is needed, which opens today's approval sheet. */
function WaitingRow({ q, peg }: { q: ThreadRequest; peg: number | null }) {
  const { c } = useTheme()
  const amount = amountText(q.amount, peg)
  const to = q.payee?.name ? ` to ${q.payee.name}` : q.model ? ` for ${q.model}` : ''
  return (
    <Press
      kind="row"
      testID="thread-request"
      accessibilityRole="link"
      accessibilityLabel={`Needs your yes, ${amount}${to}, review`}
      onPress={() => router.push({ pathname: '/approvals/[id]', params: { id: q.approval_id } })}
      style={{ alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: c.page, boxShadow: `inset 0 0 0 2px ${c.tangerine}, 0 10px 28px rgba(17,18,22,0.07)` }}>
      <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: c.tangerine }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink }}>Needs your yes</Text>
        <Text numberOfLines={1} style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2, fontVariant: ['tabular-nums'] }}>{`${amount}${to}`}</Text>
      </View>
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 14, color: c.ink }}>Review</Text>
      <Icon name="chev" size={16} color={c.ink} />
    </Press>
  )
}

/** What a decided request's card shows until Lens's thread says it: Lens's answer, kept by the request's approval id. */
export type Decided = Record<string, ThreadRequest>

/** B68.17 — the request card (CHAT-DESIGN.md section 3, "A request"): the tangerine band with "Needs your yes" and when it
 * expires, what the agent wants to pay, to whom, the two facts, Decline and Approve at 1 to 1.5, and the small line. Both
 * buttons decide through decideApproval, the approval sheet's own code: the same challenge, signature and body. A press
 * while one is on its way sends nothing more. */
function RequestCard({ q, a, agent, peg, plans, onDecided }: { q: ThreadRequest; a: AgentApproval; agent: Agent; peg: number | null; plans: readonly Plan[] | undefined; onDecided: (q: ThreadRequest, got: Exclude<DecideResult, { refusal: string }>) => void }) {
  const { client } = useSession()
  // B30.151 — while Lens holds the account for review, Approve is greyed out with its sentence, as on the sheet.
  const { held } = useAccount(client)
  const { c } = useTheme()
  const sending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState(a.waiting_for_second_approver ? 'Approved once. Waiting for a second approver.' : '')
  const card = isCardCheck(a)
  const amount = amountText(q.amount, peg)
  const memo = a.memo || a.reason
  // B69.34 — a plan's request (Lens B69.9) or a part's (B69.6): what it names is read from Lens's approval and plans.
  const planId = planOfRequest(q)
  const shown = planId ? (a.plan ?? null) : null
  const part = planId ? null : partOfApproval(a, plans ?? [])
  const plan = planId ? plans?.find((p) => p.id === planId) : part?.plan
  const booking = !!planId || !!part
  // Until the plans are read, a plan's card holds its buttons: it is never approved before it is known to stand.
  const reading = !!planId && plans === undefined
  const voided = planId ? !reading && (!shown || planVoided(shown, plan)) : !!part && partVoided(part.item, q.amount)
  const holds = booking && plan ? holdsUntil(planLive(plan).filter((i) => i.state === 'chosen')) : null
  /** A plan's or a part's Decline goes unsigned; signed as today's sheet signs it only when Lens asks for that. */
  const decline = async (): Promise<DecideResult> => {
    try {
      if ((await declineUnsigned(client, a.id)) === 'needs-signing') return decideApproval(client, a, agent.name, 'deny', '', peg)
      play('declined')
      return { approved: false, signed: false, waiting: false, approval: null }
    } catch (err) {
      play('refused')
      return { refusal: err instanceof BffError ? refusalText(err) : `Nothing changed: ${(err as Error).message}` }
    }
  }
  const decide = async (decision: 'approve' | 'deny') => {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setSaid('')
    const got = booking && decision === 'deny' ? await decline() : await decideApproval(client, a, agent.name, decision, '', peg)
    setBusy(false)
    if ('refusal' in got) {
      sending.current = false
      return setSaid(got.refusal)
    }
    if (got.waiting) {
      sending.current = false
      return setSaid(WAITING_FOR_SECOND)
    }
    onDecided(q, got)
  }
  const why: Fact | null = card
    ? ['Why it’s asking', `${subject(a)} asked the card to check with you`]
    : a.over_second_approver_line
      ? ['Why it’s asking', 'Over the second approver line']
      : q.asks_above
        ? ['Why it’s asking', `Above its ${amountText(q.asks_above, peg)} limit`]
        : null
  const what = planId ? 'plan' : part ? 'part' : a.payee ? 'payment' : 'request'
  const head = card ? 'Confirm a card payment' : planId ? `${agent.name} wants to book this plan` : part ? `${agent.name} wants to book part of this plan` : `${agent.name} wants to ${verb(a)}`
  // A plan's line names the plan and its bookings from what Lens signs, never the payee's name or the agent's memo.
  const [lead, named, after] = shown ? ['to ', shown.title, ` · ${bookings((shown.items ?? []).length)}`] : [card ? 'at ' : a.payee ? 'to ' : 'for ', subject(a), memo ? ` · ${memo}` : '']
  return (
    <View testID="thread-request-card" data-plan={planId ?? undefined} data-voided={voided ? 'true' : undefined} style={{ alignSelf: 'flex-start', width: 340, maxWidth: '100%', borderRadius: 22, overflow: 'hidden', backgroundColor: c.page, boxShadow: '0 1px 2px rgba(17,18,22,0.06), 0 10px 28px rgba(17,18,22,0.07)' }}>
      <View style={{ height: 34, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, backgroundColor: c.tangerine }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#111216' }} />
        <Text style={{ flex: 1, fontFamily: fonts.uiBold, fontSize: 13.5, color: '#111216' }}>Needs your yes</Text>
        {holds ? (
          <Text testID="request-holds" style={{ fontFamily: fonts.uiBold, fontSize: 13, color: '#111216', fontVariant: ['tabular-nums'] }}>{`Prices hold until ${clockAt(holds)}`}</Text>
        ) : q.expires_at ? (
          <Text style={{ fontFamily: fonts.uiBold, fontSize: 13, color: '#111216', fontVariant: ['tabular-nums'] }}>{`Expires ${lower(expiresWords(q.expires_at))}`}</Text>
        ) : null}
      </View>
      <View style={{ padding: 16, gap: 10 }}>
        <View style={{ gap: 2 }}>
          <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>{head}</Text>
          <Text style={{ fontFamily: fonts.display, fontSize: 36, letterSpacing: -1.08, color: c.ink, fontVariant: ['tabular-nums'] }}>{amount}</Text>
          <Text accessibilityLabel={`${lead}${named}${after}`} style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink2 }}>
            {lead}
            <Text style={{ fontFamily: fonts.uiBold, color: c.ink }}>{named}</Text>
            {after}
          </Text>
        </View>
        <Facts testID="thread-request-facts" rows={[why, q.left_this_month_after ? ['Left this month after', amountText(q.left_this_month_after, peg)] : null]} />
        {said ? <Body style={{ color: c.critical, fontSize: 14 }}>{said}</Body> : null}
        {voided ? (
          <Text testID="thread-request-voided" style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
            {`The plan changed after ${agent.name} asked, so this request no longer stands and nothing was booked. ${agent.name} asks again with the new plan.`}
          </Text>
        ) : (
          <>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Button variant="secondary" label="Decline" accessibilityLabel="Decline" haptic={false} disabled={busy || reading} hint={reading ? 'Reading the plan…' : 'Deciding…'} onPress={() => void decide('deny')} />
              </View>
              <View style={{ flex: 1.5 }}>
                <Button primary icon={biometricName === 'Face ID' ? 'faceid' : 'key'} label="Approve" accessibilityLabel="Approve" disabled={busy || reading || held !== undefined} hint={held ?? (reading ? 'Reading the plan…' : 'Deciding…')} onPress={() => void decide('approve')} />
              </View>
            </View>
            <HeldReason held={held} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="check" size={14} color={c.ink3} />
              <Text style={{ flex: 1, fontFamily: fonts.ui, fontSize: 12.5, color: c.ink3 }}>{`${biometricName === 'Face ID' ? 'Face ID' : 'Your fingerprint'} confirms it. This approves this ${what} only.`}</Text>
            </View>
          </>
        )}
      </View>
    </View>
  )
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** Re-draws when `at` passes, so a request that expires on screen loses its buttons then. */
function useExpired(at: string | null | undefined): boolean {
  const ends = at ? Date.parse(at) : NaN
  const [expired, setExpired] = useState(() => !Number.isNaN(ends) && ends <= Date.now())
  useEffect(() => {
    if (Number.isNaN(ends)) return
    const t = setTimeout(() => setExpired(true), Math.min(Math.max(0, ends - Date.now() + 50), 2 ** 31 - 1))
    return () => clearTimeout(t)
  }, [ends])
  return expired
}

/** A request in the thread: decided here, it is the decision Lens answered; expired, the card nobody answered; otherwise the
 * request card, or the row to today's sheet when this phone could not read its approval. */
function Request({ q, a, decided, agent, peg, plans, onDecided }: { q: ThreadRequest; a: AgentApproval | undefined; decided: ThreadRequest | undefined; agent: Agent; peg: number | null; plans: readonly Plan[] | undefined; onDecided: (q: ThreadRequest, got: Exclude<DecideResult, { refusal: string }>) => void }) {
  const expired = useExpired(q.expires_at)
  if (decided) return <Decision q={decided} peg={peg} plans={plans} />
  if (expired) return <Decision q={{ ...q, outcome: 'expired' }} peg={peg} plans={plans} />
  return a ? <RequestCard q={q} a={a} agent={agent} peg={peg} plans={plans} onDecided={onDecided} /> : <WaitingRow q={q} peg={peg} />
}

/** The thread: the first line, the day pills and every item, 7 apart. */
export function Thread({
  agent,
  items,
  peg,
  approvals,
  decided = {},
  onDecided = () => undefined,
  onChanged = () => undefined,
  onShare,
  onAnswered,
  plans,
  onAsk,
}: {
  agent: Agent
  items: readonly ThreadItem[]
  peg: number | null
  /** B68.17 — the approvals waiting, by id: a request is decided on its card from what Lens holds for it */
  approvals?: ReadonlyMap<string, AgentApproval>
  decided?: Decided
  onDecided?: (q: ThreadRequest, got: Exclude<DecideResult, { refusal: string }>) => void
  /** B69.30 — a plan changed here (an option chosen): read the thread again */
  onChanged?: () => void
  /** B69.30 — "Share this plan" on a plan card */
  onShare?: (plan: Plan) => void
  /** B69.46 — an answer to the agent's questions was sent, as the owner's message: wait for the agent's reply */
  onAnswered?: (message: ThreadMessage) => void
  /** B69.34 — the workspace's plans as Lens has them now, which a booking request is judged against; undefined until read */
  plans?: readonly Plan[]
  /** B69.34 — a part chosen on the Trip protection card: its ask goes in the message box */
  onAsk?: (words: string) => void
}) {
  return (
    <View accessibilityLabel={`Your chat with ${agent.name}`} style={{ gap: 7 }}>
      {threadPieces(items).map((p, i) => {
        if (p.kind === 'first') return <FirstLine key="first" name={agent.name} />
        if (p.kind === 'day') return <DayPill key={`day-${i}`} words={p.words} />
        if (p.kind === 'strip') return <OptionStrip key={`strip-${p.strip[0].item.id}-${i}`} strip={p.strip} onChanged={onChanged} />
        const it = p.item
        const key = `${it.kind}-${it.message?.id ?? it.request?.approval_id ?? it.receipt?.id ?? it.plan?.id ?? it.service?.id ?? it.questions?.id ?? i}-${i}`
        return (
          <Fragment key={key}>
            {it.kind === 'message' && it.message ? <Bubble m={it.message} agentId={agent.id} /> : null}
            {it.kind === 'plan' && it.plan ? <PlanCard plan={it.plan} onShare={onShare} agentName={agent.name} /> : null}
            {it.kind === 'plan' && it.plan && onAsk && needsProtection(it.plan) && it.plan.status !== 'cancelled' && it.plan.status !== 'booked' && !planLive(it.plan).some((i) => i.state === 'booked') && !planAsked(items, it.plan.id) ? (
              <TripProtectionCard plan={it.plan} agentName={agent.name} onAsk={onAsk} />
            ) : null}
            {it.kind === 'service' && it.service ? <ServiceCard s={it.service} agent={agent} onChanged={onChanged} /> : null}
            {it.kind === 'questions' && it.questions ? <QuestionsBlock asked={it.questions} agentId={agent.id} onAnswered={onAnswered} onChanged={onChanged} /> : null}
            {it.kind === 'receipt' && it.receipt ? <Receipt r={it.receipt} at={it.at} agent={agent} peg={peg} /> : null}
            {it.kind === 'request' && it.request ? <Request q={it.request} a={approvals?.get(it.request.approval_id)} decided={decided[it.request.approval_id]} agent={agent} peg={peg} plans={plans} onDecided={onDecided} /> : null}
            {it.kind === 'decision' && it.request ? <Decision q={it.request} peg={peg} plans={plans} /> : null}
          </Fragment>
        )
      })}
    </View>
  )
}

/** The composer: the money button in the agent's currency sign, the message box with (B69.30) its + at the left, and Send;
 * what the + added waits above it. */
export function Composer({
  name,
  sign,
  text,
  onText,
  sending,
  onSend,
  onMoney,
  onAdd,
  added = [],
  onRemove = () => undefined,
}: {
  name: string
  sign: string
  text: string
  onText: (t: string) => void
  sending: boolean
  onSend: () => void
  onMoney: () => void
  /** B69.30 — opens "Add to this chat" */
  onAdd?: () => void
  added?: readonly Added[]
  onRemove?: (i: number) => void
}) {
  const { c } = useTheme()
  const empty = text.trim() === '' && !added.length
  return (
    <View>
      <AddedRow added={added} onRemove={onRemove} />
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Press kind="round" accessibilityRole="button" accessibilityLabel={`${name}’s money`} onPress={onMoney} radius={26}>
        <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.page, borderWidth: 1.5, borderColor: c.control }}>
          <Text style={{ fontFamily: fonts.display, fontSize: 22, color: c.ink }}>{sign}</Text>
        </View>
      </Press>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 26, borderWidth: 1.5, borderColor: c.control, backgroundColor: c.page, paddingLeft: onAdd ? 3 : 16, paddingRight: 3 }}>
        {onAdd ? (
          <Press kind="round" accessibilityRole="button" accessibilityLabel="Add to this chat" onPress={onAdd} radius={22} style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginRight: 6, boxShadow: `inset 0 0 0 1px ${c.hairline === 'transparent' ? c.line : c.hairline}` }}>
            <Icon name="plus" size={18} color={c.ink} />
          </Press>
        ) : null}
        <TextInput
          accessibilityLabel={`Message ${name}`}
          placeholder={`Message ${name}`}
          placeholderTextColor={c.ink3}
          maxLength={4000}
          value={text}
          onChangeText={onText}
          onSubmitEditing={onSend}
          returnKeyType="send"
          style={{ flex: 1, height: '100%', fontFamily: fonts.ui, fontSize: 16, color: c.ink }}
        />
        <Press
          kind="round"
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: empty || sending }}
          accessibilityHint={empty ? `Write to ${name} first` : sending ? 'Sending…' : undefined}
          disabled={empty || sending}
          onPress={onSend}
          style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.ink, opacity: empty || sending ? 0.5 : 1 }}>
          <Icon name="arrowUp" size={16} color={c.page} />
        </Press>
      </View>
    </View>
    </View>
  )
}

/** "[Name]'s money": Add money, Take back, Change a limit and Pause, each opening today's sheets and pages. */
export function MoneySheet({
  open,
  onClose,
  agent,
  paused,
  held,
  line,
  busy,
  onPause,
}: {
  open: boolean
  onClose: () => void
  agent: Agent
  paused: boolean
  /** Lens's sentence while it holds the account: adding and taking back wait */
  held?: string
  /** "Juno holds €600.00 and pays up to €250.00 on its own." */
  line: string
  busy: boolean
  onPause: () => void
}) {
  const { c } = useTheme()
  const go = (to: () => void) => () => {
    onClose()
    to()
  }
  const page = (open?: string) => () => router.push({ pathname: '/agents/[id]', params: open ? { id: agent.id, open } : { id: agent.id } })
  const rows: { icon: IconName; words: string; sub: string; onPress: () => void; disabled?: boolean }[] = [
    { icon: 'plus', words: 'Add money', sub: 'From your account', onPress: go(page('fund')), disabled: held !== undefined },
    { icon: 'arrowDown', words: 'Take back', sub: 'Into your account', onPress: go(page('take_back')), disabled: held !== undefined },
    { icon: 'sliders', words: 'Change a limit', sub: 'Per payment, per day, per month', onPress: go(() => router.navigate('/cards')) },
    paused
      ? { icon: 'faceid', words: `Resume ${agent.name}`, sub: 'On its page, signed on this phone', onPress: go(page('resume')) }
      : { icon: 'pause', words: `Pause ${agent.name}`, sub: 'It pays nothing until you resume it', onPress: onPause, disabled: busy },
  ]
  return (
    <BottomSheet visible={open} onClose={onClose} testID="thread-money" edge={false}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={{ flexShrink: 1, fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
          {`${agent.name}’s money`}
        </Text>
        <MoneyLabel capability={HOME_MONEY} />
      </View>
      <Body muted>{line}</Body>
      {held ? <Body muted>{held}</Body> : null}
      <View>
        {rows.map((r) => (
          <Press key={r.words} kind="row" accessibilityRole="button" accessibilityLabel={r.words} accessibilityState={{ disabled: r.disabled }} accessibilityHint={r.disabled ? held ?? 'Pausing…' : undefined} disabled={r.disabled} onPress={r.onPress} style={{ opacity: r.disabled ? 0.45 : 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}>
              <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
                <Icon name={r.icon} size={20} color={c.ink} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>{r.words}</Text>
                <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3 }}>{r.sub}</Text>
              </View>
              <Icon name="chev" size={18} color={c.ink3} />
            </View>
          </Press>
        ))}
      </View>
    </BottomSheet>
  )
}

