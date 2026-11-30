import { agentCurrency, BffError, formatMinor, heldIn, heldMinor, refusalText, type ThreadItem, type ThreadMessage } from '@talyvor/bff-client'
import { useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useAccount } from '@/account'
import { balancesByCurrency } from '@/balances'
import { Composer, currencySign, MoneySheet, REPLY_POLL_MS, REPLY_POLLS, Thread, ThreadHeader } from '@/components/agent-thread'
import { faceOf } from '@/components/face'
import { Body, LoadState, Screen, useLoad } from '@/components/ui'
import { useSession } from '@/session'
import { play } from '@/sound'
import { agentColours, useTheme } from '@/theme'
import { syncWidget } from '@/widget-sync'

// B68.16 — a chat with an agent (CHAT-DESIGN.md section 3), opened from its row in Chats: the agent's colour behind it,
// its thread from Lens (B68.4, through the BFF's B68.6), and the composer. Opening it marks it read; what the owner sends
// is kept by Lens, and the agent's answer is read again until it lands (B68.3 answers in the background).

export default function AgentChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { client, peg } = useSession()
  const { c } = useTheme()
  const { shows, held: accountHeld } = useAccount(client)

  const load = useCallback(async () => {
    const gone = (err: unknown) => {
      if (err instanceof BffError && err.status === 404) return null
      throw err
    }
    const [summary, rules, thread] = await Promise.all([client.summary(id).catch(gone), client.rules(id).catch(gone), client.agentThread(id).catch(gone)])
    return summary && rules && thread ? { summary, rules, items: thread.items ?? [] } : 'gone'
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

  const loaded = data && data !== 'gone' ? data : null
  useEffect(() => {
    if (!loaded) return
    // Opening the chat marks it read; a marker that is not kept is kept on the next open.
    void client.markAgentThreadRead(id).catch(() => undefined)
  }, [loaded, client, id])
  useEffect(() => () => void (polls.current && clearTimeout(polls.current)), [])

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

  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    setSaid('')
    try {
      const mine = await client.sendAgentMessage(id, body)
      setSent((s) => [...s, mine])
      setText('')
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
          />
        ) : undefined
      }>
      <LoadState loading={loading && !data} error={error} />
      {data === 'gone' ? <Body muted>This agent is not in your workspace.</Body> : null}
      {agent ? <Thread agent={agent} items={all} peg={peg} /> : null}
      {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
      {agent ? <MoneySheet open={money} onClose={() => setMoney(false)} agent={agent} paused={paused} held={accountHeld} line={moneyLine} busy={busy} onPause={() => void pause()} /> : null}
    </Screen>
  )
}
