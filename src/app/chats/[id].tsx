import { type AgentApproval, agentCurrency, BffError, formatMinor, heldIn, heldMinor, type Plan, refusalText, type ThreadItem, type ThreadMessage, type ThreadRequest } from '@talyvor/bff-client'
import { useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useAccount } from '@/account'
import { balancesByCurrency } from '@/balances'
import type { DecideResult } from '@/components/approval-card'
import { Composer, currencySign, type Decided, MoneySheet, REPLY_POLL_MS, REPLY_POLLS, Thread, ThreadHeader } from '@/components/agent-thread'
import { faceOf } from '@/components/face'
import { type Added, AddSheet, PlanShareSheet } from '@/components/thread-services'
import { Body, LoadState, Screen, useLoad } from '@/components/ui'
import { ADDED_MAX } from '@/plan-services'
import { useSession } from '@/session'
import { play } from '@/sound'
import { agentColours, useTheme } from '@/theme'
import { syncWidget } from '@/widget-sync'

// B68.16 — a chat with an agent (CHAT-DESIGN.md section 3), opened from its row in Chats: the agent's colour behind it,
// its thread from Lens (B68.4, through the BFF's B68.6), and the composer. Opening it marks it read; what the owner sends
// is kept by Lens, and the agent's answer is read again until it lands (B68.3 answers in the background). B68.17: a request
// that waits is decided on its card, through the approval sheet's own code; the card turns into the decision at once, and
// the chat is read again until the agent's answer or the receipt lands.
// B69.30: the + adds a photo, a PDF or a link to the next message; an option chosen reads the thread again, so the plan
// and its total change at once; "Share this plan" opens the share sheet; "Ask [Name] for" on an option in full comes back
// here with its words in the message box (`ask`).

export default function AgentChatScreen() {
  const { id, ask } = useLocalSearchParams<{ id: string; ask?: string }>()
  const { client, peg } = useSession()
  const { c } = useTheme()
  const { shows, held: accountHeld } = useAccount(client)

  const load = useCallback(async () => {
    const gone = (err: unknown) => {
      if (err instanceof BffError && err.status === 404) return null
      throw err
    }
    // The approvals waiting, which a request's card decides; unread, each request is the row to today's sheet.
    const waiting = client.approvals().then(
      (r) => new Map((r.approvals ?? []).filter((a) => a.status === 'pending' && a.agent_id === id).map((a) => [a.id, a])),
      () => new Map<string, AgentApproval>(),
    )
    // B69.34 — the plans as Lens has them now, which a request to book one is judged against; unread, its card holds.
    const plans = client.plans().catch(() => undefined)
    const [summary, rules, thread, approvals, planList] = await Promise.all([client.summary(id).catch(gone), client.rules(id).catch(gone), client.agentThread(id).catch(gone), waiting, plans])
    return summary && rules && thread ? { summary, rules, items: thread.items ?? [], approvals, plans: planList } : 'gone'
  }, [client, id])
  const { data, error, loading, reload } = useLoad(load)

  // The thread as read again after a message, until the screen is read anew.
  const [polled, setPolled] = useState<{ from: unknown; items: ThreadItem[] } | null>(null)
  // What was sent and is not in a read of the thread yet.
  const [sent, setSent] = useState<ThreadMessage[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [said, setSaid] = useState('')
  const [money, setMoney] = useState(false)
  const [busy, setBusy] = useState(false)
  const polls = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Requests decided here, as Lens answered, until its thread says so; and when, for reading it again until the answer lands.
  const [decided, setDecided] = useState<Decided>({})
  const [after, setAfter] = useState<{ at: number; left: number } | null>(null)
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState<Added[]>([])
  const [sharing, setSharing] = useState<Plan | null>(null)
  // Words an option's "Ask [Name] for" brought, once for each time it brings them.
  const [asked, setAsked] = useState<string | undefined>(undefined)
  if (ask !== asked) {
    setAsked(ask)
    if (ask) setText(ask)
  }

  const loaded = data && data !== 'gone' ? data : null
  useEffect(() => {
    if (!loaded) return
    // Opening the chat marks it read; a marker that is not kept is kept on the next open.
    void client.markAgentThreadRead(id).catch(() => undefined)
  }, [loaded, client, id])
  useEffect(() => () => void (polls.current && clearTimeout(polls.current)), [])
  useEffect(() => {
    if (!after || !loaded) return
    const landed = loaded.items.some((it) => Date.parse(it.at) >= after.at && (it.kind === 'receipt' || it.message?.author === 'agent'))
    if (landed || after.left <= 0) return
    const t = setTimeout(() => {
      setAfter({ ...after, left: after.left - 1 })
      reload()
    }, REPLY_POLL_MS)
    return () => clearTimeout(t)
  }, [after, loaded, reload])

  const onDecided = (q: ThreadRequest, got: Exclude<DecideResult, { refusal: string }>) => {
    const at = got.approval?.decided_at ?? new Date().toISOString()
    setDecided((d) => ({ ...d, [q.approval_id]: { ...q, outcome: got.approved ? 'approved' : 'declined', decided_at: at, by: { kind: 'owner' } } }))
    setAfter({ at: Date.parse(at), left: REPLY_POLLS })
    reload()
    void syncWidget(client)
  }

  const shown = (polled && polled.from === loaded ? polled.items : loaded?.items) ?? []
  const kept = new Set(shown.flatMap((it) => (it.message ? [it.message.id] : [])))
  const all = [...shown, ...sent.filter((m) => !kept.has(m.id)).map((m): ThreadItem => ({ kind: 'message', at: m.created_at, message: m }))]

  /** Reads the thread again until an answer after `mine` lands, or Lens says why there is none. */
  const awaitReply = (mine: ThreadMessage, left: number) => {
    polls.current = setTimeout(async () => {
      try {
        const page = await client.agentThread(id)
        const next = page.items ?? []
        setPolled({ from: loaded, items: next })
        const answered = next.some((it) => it.message?.author === 'agent' && new Date(it.at) > new Date(mine.created_at))
        const stopped = next.some((it) => it.message?.id === mine.id && !!it.message.stopped)
        if (answered) void client.markAgentThreadRead(id).catch(() => undefined)
        if (answered || stopped || left <= 1) return
      } catch {
        if (left <= 1) return
      }
      awaitReply(mine, left - 1)
    }, REPLY_POLL_MS)
  }

  // B69.46 — an answer to the agent's questions went as the owner's message: shown at once, then the thread is read again
  // until the agent replies, as after a message.
  const answered = (mine: ThreadMessage) => {
    setSent((s) => [...s, mine])
    if (polls.current) clearTimeout(polls.current)
    awaitReply(mine, REPLY_POLLS)
  }

  const send = async () => {
    const body = text.trim()
    if ((!body && !added.length) || sending) return
    setSending(true)
    setSaid('')
    try {
      const mine = await client.sendAgentMessage(id, body, {
        attachments: added.flatMap((a) => (a.kind === 'file' ? [a.attachment.id] : [])),
        links: added.flatMap((a) => (a.kind === 'link' ? [a.url] : [])),
      })
      setSent((s) => [...s, mine])
      setText('')
      setAdded([])
      if (polls.current) clearTimeout(polls.current)
      awaitReply(mine, REPLY_POLLS)
    } catch (err) {
      setSaid(err instanceof BffError ? refusalText(err) : 'Not sent. Check your connection and try again.')
    } finally {
      setSending(false)
    }
  }

  const agent = loaded?.summary.agent
  const paused = !!agent?.paused_at || !!loaded?.summary.all_paused_at
  const held = loaded && shows ? balancesByCurrency(loaded.summary.currency_accounts ?? [], shows) : []
  // The sheet's line: what it holds, and what it pays on its own before it asks.
  const asks = loaded && peg ? heldMinor(loaded.rules, 'approval_above_minor', peg) : 0
  const holds = held.length ? held.map((h) => formatMinor(h.minor, h.currency)).join(' and ') : null
  const moneyLine = !agent
    ? ''
    : `${agent.name} ${holds ? `holds ${holds}` : 'holds nothing yet'}${asks > 0 && loaded ? ` and pays up to ${formatMinor(asks, heldIn(loaded.rules))} on its own` : ''}.`
  const own = agentColours[faceOf(agent ?? { id }).colour]

  // Pause, as the agent's page pauses it.
  const pause = async () => {
    if (!agent) return
    setBusy(true)
    setSaid('')
    try {
      await client.pause(agent.id, 'Paused from the phone app')
      play('pause')
      setMoney(false)
      reload()
      void syncWidget(client)
    } catch (err) {
      setMoney(false)
      setSaid(refusalText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen
      backdrop="calm"
      agent
      hues={[own, own]}
      still={paused}
      toEnd
      header={agent ? <ThreadHeader agent={agent} paused={paused} held={held} /> : undefined}
      footer={
        agent ? (
          <Composer
            name={agent.name}
            sign={currencySign(held[0]?.currency ?? agentCurrency(agent))}
            text={text}
            onText={setText}
            sending={sending}
            onSend={() => void send()}
            onMoney={() => setMoney(true)}
            onAdd={() => setAdding(true)}
            added={added}
            onRemove={(i) => setAdded((now) => now.filter((_, k) => k !== i))}
          />
        ) : undefined
      }>
      <LoadState loading={loading && !data} error={error} />
      {data === 'gone' ? <Body muted>This agent is not in your workspace.</Body> : null}
      {agent ? <Thread agent={agent} items={all} peg={peg} approvals={loaded?.approvals} decided={decided} onDecided={onDecided} onChanged={reload} onShare={setSharing} onAnswered={answered} plans={loaded?.plans} onAsk={setText} /> : null}
      {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
      {agent ? <AddSheet open={adding} onClose={() => setAdding(false)} agentId={agent.id} agentName={agent.name} room={ADDED_MAX - added.length} onAdded={(a) => setAdded((now) => [...now, a])} /> : null}
      <PlanShareSheet plan={sharing} onClose={() => setSharing(null)} />
      {agent ? <MoneySheet open={money} onClose={() => setMoney(false)} agent={agent} paused={paused} held={accountHeld} line={moneyLine} busy={busy} onPause={() => void pause()} /> : null}
    </Screen>
  )
}
