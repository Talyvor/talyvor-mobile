import { formatMinor, type Agent, type AgentRules, type CurrencyAccount, type Spending } from '@talyvor/bff-client'
import { Link, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { useAccount, type Shows } from '@/account'
import { balancesByCurrency, isStablecoin } from '@/balances'
import { HOME_MONEY } from '@/components/home'
import { Face } from '@/components/face'
import { FlightSource, useTakeOff } from '@/components/picture-flight'
import { Icon, type IconName } from '@/components/icon'
import { DecidedApprovals, PendingApprovals } from '@/components/approval-card'
import { KeyEnrolmentCards } from '@/components/key-enrolment-cards'
import { KeyRecoveryCard } from '@/components/key-recovery-card'
import { MoneyLabel, approvalCapability, paymentRequestCapabilities } from '@/components/money-label'
import { PhoneKeyCard } from '@/components/phone-key-card'
import { PreparedPaymentCard, decidedPrepared, pendingPrepared } from '@/components/prepared-payment-card'
import { Bar, Body, Card, Chip, Headline, LoadState, Screen, useLoad } from '@/components/ui'
import { useSession } from '@/session'
import { spendPeriod } from '@/spending'
import { fonts, useTheme } from '@/theme'
import { setWaiting } from '@/waiting'

/** B68.14 — Chats, the first screen after the passcode (CHAT-DESIGN.md section 1): the Agents and Approvals tabs folded
 * into one. What waits for your yes is first (payments prepared for you, agents' requests, a browser or phone asking to
 * approve too), then each agent, then what was decided. The Agents filter shows the agents alone, and a link to Agents
 * opens it. B68.15 draws this as the chat list from /api/chats.
 * B61.54 and B57.176 — each agent as a card with its picture, what it holds in its own currency, Running or Paused and
 * what it spent this month of its monthly limit; Pause every agent and New agent at the top right. */
export default function ChatsScreen() {
  const { client } = useSession()
  const { shows } = useAccount(client)
  // B57.69 — a key_enrolment push names the waiting key whose sheet opens.
  const params = useLocalSearchParams<{ filter?: string; enrolment?: string }>()
  // The filter a link asked for, until you pick another; a new link asks again.
  const asked: Filter = params.filter === 'agents' ? 'agents' : 'all'
  const [picked, setPicked] = useState<{ asked: Filter; filter: Filter }>({ asked, filter: asked })
  const filter = picked.asked === asked ? picked.filter : asked
  const setFilter = (f: Filter) => setPicked({ asked, filter: f })
  const load = useCallback(async () => {
    const month = spendPeriod('month')
    const [book, accounts, approvals, spending, prepared, preparedDecided] = await Promise.all([
      client.book(),
      // What waits for your yes never waits on the balances: a failed read leaves them off the agents' cards.
      client.moneyAccounts().catch(() => ({ accounts: [] })),
      client.approvals(),
      // The month's line is drawn only from what is read; a failed read leaves it out, never the list.
      client.spending(month.from, month.to).catch(() => null),
      pendingPrepared(client),
      decidedPrepared(client),
    ])
    const live = (book.agents ?? []).filter((a) => !a.archived_at)
    const rules = await Promise.all(live.map((a) => client.rules(a.id).catch(() => null)))
    return {
      book,
      agents: live,
      rules: Object.fromEntries(live.map((a, i) => [a.id, rules[i]])) as Record<string, AgentRules | null>,
      spending,
      accounts: accounts.accounts ?? [],
      approvals: approvals.approvals ?? [],
      prepared,
      preparedDecided,
    }
  }, [client])
  const { data, error, loading, reload } = useLoad(load)
  const [keysWaiting, setKeysWaiting] = useState(0)
  const agents = data?.agents ?? []
  const allPaused = !!data?.book.all_paused_at
  const pending = (data?.approvals ?? []).filter((a) => a.status === 'pending')
  const decided = (data?.approvals ?? []).filter((a) => a.status !== 'pending')
  // One label for the screen: Live only when every capability a row moves money on is live.
  const capabilities = [...new Set([...HOME_MONEY, ...pending.map((a) => approvalCapability(a, agents)), ...paymentRequestCapabilities(data?.prepared ?? [])])]
  useEffect(() => {
    if (data) setWaiting(pending.length + data.prepared.length)
  }, [data, pending.length])
  const all = filter === 'all'

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flexShrink: 1 }}>
          <Headline>Chats</Headline>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <MoneyLabel capability={capabilities} />
          {/* Pause every agent stays at hand, as the web's top bar keeps it; Resume every agent once all are paused. */}
          {agents.length ? <TopButton href="/pause-all" icon={allPaused ? 'arrow' : 'pause'} label={allPaused ? 'Resume every agent' : 'Pause every agent'} /> : null}
          {data && shows ? <TopButton href="/agents/new" icon="plus" label="New agent" /> : null}
        </View>
      </View>
      {/* A recovery of this account's key started without the code is said on the first screen too, not only on Money. */}
      <KeyRecoveryCard />
      <Filters on={filter} onPick={setFilter} />
      <LoadState loading={loading && !data} error={error} />
      {all
        ? data?.prepared.map((r) => (
            <PreparedPaymentCard key={r.id} request={r} label={false} />
          ))
        : null}
      {all && data ? <PendingApprovals pending={pending} agents={agents} allPaused={allPaused} labels={false} onDecided={reload} /> : null}
      {/* Mounted on both filters, so the count of keys waiting and a push's sheet do not wait for All. */}
      <View style={all ? undefined : { display: 'none' }}>
        <KeyEnrolmentCards onWaiting={setKeysWaiting} open={params.enrolment} />
      </View>
      {all && data && pending.length === 0 && data.prepared.length === 0 && !keysWaiting ? (
        <Card white tight>
          <Body muted>Nothing is waiting for you.</Body>
        </Card>
      ) : null}
      {data && shows ? (
        agents.length === 0 ? (
          <Body muted>No agents yet. Press the plus to make one.</Body>
        ) : (
          <View style={{ gap: 12 }}>
            {agents.map((a) => (
              <AgentCard
                key={a.id}
                agent={a}
                accounts={data.accounts}
                shows={shows}
                rules={data.rules[a.id]}
                spending={data.spending}
                waiting={pending.some((p) => p.agent_id === a.id)}
                paused={!!a.paused_at || allPaused}
              />
            ))}
          </View>
        )
      ) : null}
      {all && data ? <DecidedApprovals decided={decided} agents={agents} prepared={data.preparedDecided} /> : null}
      {all ? <PhoneKeyCard /> : null}
    </Screen>
  )
}

type Filter = 'all' | 'agents'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'agents', label: 'Agents' },
]

/** The filters, one row of 44-high pills: the one you are on in ink, the others glass. */
function Filters({ on, onPick }: { on: Filter; onPick: (f: Filter) => void }) {
  const { c } = useTheme()
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: 8 }}>
      {FILTERS.map((f) => {
        const selected = f.id === on
        return (
          <Pressable
            key={f.id}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={f.label}
            onPress={() => onPick(f.id)}
            style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, justifyContent: 'center', backgroundColor: selected ? c.ink : c.page, borderWidth: StyleSheet.hairlineWidth, borderColor: selected ? c.ink : c.line }}>
            <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: selected ? c.page : c.ink }}>{f.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

function TopButton({ href, icon, label }: { href: '/pause-all' | '/agents/new'; icon: IconName; label: string }) {
  const { c } = useTheme()
  return (
    <Link href={href} asChild>
      <Pressable accessibilityRole="link" accessibilityLabel={label} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
          <Icon name={icon} size={20} color={c.ink} />
        </View>
      </Pressable>
    </Link>
  )
}

/** What the agent spent this month of its monthly limit, both in its rules' currency; nothing without a limit. */
function monthOf(agent: Agent, rules: AgentRules | null, spending: Spending | null) {
  const currency = rules?.currency
  const limit = rules?.monthly_limit_minor ?? 0
  if (!currency || limit <= 0 || !spending) return null
  const spent = (spending.totals ?? []).filter((t) => t.agent_id === agent.id && t.currency === currency).reduce((n, t) => n + t.total_minor, 0)
  return { spent, limit, words: `${formatMinor(spent, currency)} of ${formatMinor(limit, currency)} this month` }
}

function AgentCard({
  agent,
  accounts,
  shows,
  rules,
  spending,
  waiting,
  paused,
}: {
  agent: Agent
  accounts: readonly CurrencyAccount[]
  shows: Shows
  rules: AgentRules | null
  spending: Spending | null
  waiting: boolean
  paused: boolean
}) {
  const { c } = useTheme()
  const held = balancesByCurrency(
    accounts.filter((x) => x.agent_id === agent.id),
    shows,
  )
  const fiat = held.filter((h) => !isStablecoin(h.currency))
  const coins = held.filter((h) => isStablecoin(h.currency))
  const month = monthOf(agent, rules, spending)
  const state = paused ? 'asleep' : 'happy'
  const { ref, takeOff, flying } = useTakeOff(agent, state)
  return (
    <Link href={{ pathname: '/agents/[id]', params: { id: agent.id } }} asChild>
      <Pressable accessibilityRole="link" onPress={takeOff} accessibilityLabel={`${agent.name}, ${paused ? 'paused' : 'running'}`}>
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <FlightSource face={ref} flying={flying}>
              <Face agent={agent} state={state} waiting={waiting} size={44} />
            </FlightSource>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: fonts.uiBold, fontSize: 17, color: c.ink }}>{agent.name}</Text>
              {agent.description ? <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3 }}>{agent.description}</Text> : null}
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              {fiat.length ? (
                <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink, fontVariant: ['tabular-nums'] }}>{fiat.map((h) => formatMinor(h.minor, h.currency)).join(' + ')}</Text>
              ) : null}
              {coins.map((h) => (
                <Text key={h.currency} style={{ fontFamily: fiat.length ? fonts.ui : fonts.uiBold, fontSize: fiat.length ? 12.5 : 15, color: fiat.length ? c.ink3 : c.ink, fontVariant: ['tabular-nums'] }}>
                  {formatMinor(h.minor, h.currency)}
                </Text>
              ))}
              {paused ? (
                <Chip tone="paused">Paused</Chip>
              ) : (
                <Chip tone="good" dot>
                  Running
                </Chip>
              )}
            </View>
          </View>
          {month ? (
            <>
              <Bar thin value={month.spent / month.limit} label={`${agent.name}: ${month.words}`} />
              <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3, fontVariant: ['tabular-nums'] }}>{month.words}</Text>
            </>
          ) : null}
        </Card>
      </Pressable>
    </Link>
  )
}
