import { formatLXC, refusalText, type StatementFormat } from '@talyvor/bff-client'
import { File, Paths } from 'expo-file-system'
import { useLocalSearchParams } from 'expo-router'
import * as Sharing from 'expo-sharing'
import { useCallback, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

import { MoneyLinks } from '@/components/home'
import { AGENT_CREDIT, MoneyLabel } from '@/components/money-label'
import { moneyParts } from '@/components/money'
import { Landed, useLanded } from '@/components/live'
import { StatementsTab } from '@/components/statement-paper'
import { Back, Body, Button, Card, Eyebrow, Field, Headline, LoadState, Row, Screen, useLoad } from '@/components/ui'
import { ACTIVITY_KINDS, day, filterLines, monthName, monthPeriod, when } from '@/activity'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// B59.35 — Activity, from Home and from an agent: every movement in a month, filtered by agent, by kind and by words as
// the web's statement is (suite B28.51), and the statement for the period to download as the web's Download writes it.
// B57.132 — drawn in Pocket: its own Back and headline with the label, the period as the statement's line under it, the
// filters as Pocket's tabs, and every movement as the statement's rows, in dollars (B61.15).
// B61.135 — Statements is a tab of Activity (pocket-live DESIGN.md 16.2): one balance's or one agent's statement as paper.

const FORMATS: readonly [StatementFormat, string][] = [
  ['csv', 'CSV'],
  ['json', 'JSON'],
  ['pdf', 'PDF'],
  ['journal', 'Journal for Xero or QuickBooks'],
]

const MIME: Record<StatementFormat, string> = { csv: 'text/csv', json: 'application/json', pdf: 'application/pdf', journal: 'text/csv' }

/** A movement's amount as the statement draws it: the first figure over the one beside it, at the right. */
function Amount({ micros, peg }: { micros: number; peg: number | null }) {
  const { c } = useTheme()
  const sign = micros > 0 ? '+' : ''
  const written = formatLXC(micros, peg)
  const { large, small } = moneyParts(written)
  return (
    <View accessible accessibilityLabel={sign + written} style={{ alignItems: 'flex-end' }}>
      <Text style={{ fontFamily: fonts.display, fontSize: 15, color: c.ink, fontVariant: ['tabular-nums'] }}>{sign + large}</Text>
      {small ? <Text style={{ fontFamily: fonts.uiMedium, fontSize: 12.5, color: c.ink3, fontVariant: ['tabular-nums'] }}>{sign + small}</Text> : null}
    </View>
  )
}

/** A choice of one, as a row of Pocket's tabs that scrolls sideways: cloud, the one chosen in ink. */
function Pills<T extends string | number | null>({ label, options, value, onChange }: { label: string; options: readonly [T, string][]; value: T; onChange: (v: T) => void }) {
  const { c } = useTheme()
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel={label} contentContainerStyle={{ gap: 8 }}>
      {options.map(([v, words]) => {
        const on = v === value
        return (
          <Pressable
            key={String(v)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => onChange(v)}
            hitSlop={{ top: 6, bottom: 6 }}
            style={{ height: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: on ? c.primary : c.cloud, boxShadow: on ? undefined : `inset 0 0 0 1px ${c.frostLine}` }}>
            <Text style={{ fontFamily: fonts.uiBold, fontSize: 14, color: on ? c.onPrimary : c.ink }}>{words}</Text>
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

/** Activity's tabs as Pocket's .seg: cloud, the one chosen in ink. */
function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly T[]; value: T; onChange: (t: T) => void }) {
  const { c } = useTheme()
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={{ gap: 6, padding: 2 }}>
      {tabs.map((t) => {
        const on = t === value
        return (
          <Pressable
            key={t}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(t)}
            style={{ height: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: on ? c.primary : c.cloud, boxShadow: on ? undefined : `inset 0 0 0 1px ${c.frostLine}` }}>
            <Text style={{ fontFamily: fonts.uiBold, fontSize: 14, color: on ? c.onPrimary : c.ink2 }}>{t}</Text>
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

export default function ActivityScreen() {
  const params = useLocalSearchParams<{ agent?: string; tab?: string }>()
  const [tab, setTab] = useState<'All' | 'Statements'>(params.tab === 'statements' ? 'Statements' : 'All')
  return tab === 'Statements' ? (
    <Screen>
      <Back home="/money" />
      <Headline>Activity</Headline>
      <Tabs tabs={['All', 'Statements'] as const} value={tab} onChange={setTab} />
      <StatementsTab />
    </Screen>
  ) : (
    <Movements agent={params.agent} tabs={<Tabs tabs={['All', 'Statements'] as const} value={tab} onChange={setTab} />} />
  )
}

function Movements({ agent: agentParam, tabs }: { agent?: string; tabs: ReactNode }) {
  const { client, peg } = useSession()
  const [month, setMonth] = useState<'this' | 'last'>('this')
  const [agent, setAgent] = useState<string | null>(agentParam ?? null)
  const [kindAt, setKindAt] = useState(0)
  const [q, setQ] = useState('')
  const [format, setFormat] = useState<StatementFormat>('csv')
  const [preparing, setPreparing] = useState(false)
  const [said, setSaid] = useState<string | null>(null)

  const period = monthPeriod(month)
  const load = useCallback(async () => {
    const [book, statement] = await Promise.all([client.book(), client.statement(period.from, period.to)])
    return { agents: book.agents ?? [], lines: statement.lines ?? [] }
  }, [client, period.from, period.to])
  const { data, error, loading, reload } = useLoad(load)
  const agents = data?.agents ?? []
  const who = agent ? `${agents.find((a) => a.id === agent)?.name ?? 'This agent'}’s` : 'every agent’s'
  const accountName = (account: string) =>
    account.startsWith('agent:') ? (agents.find((a) => `agent:${a.id}` === account)?.name ?? account.slice(6)) : account
  const lines = filterLines(data?.lines ?? [], { agent, kinds: ACTIVITY_KINDS[kindAt].kinds, q })
  // B61.78 — a movement that arrives after the first read drops into the list with a tint that fades.
  const landed = useLanded(
    (data?.lines ?? []).map((l) => l.posting_id),
    !!data && !loading && !error,
    period.from,
  )

  const download = async () => {
    setPreparing(true)
    setSaid(null)
    try {
      const stem = agent ? (agents.find((a) => a.id === agent)?.name ?? 'agent').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'agent' : 'agent-wallets'
      const last = day(new Date(Date.parse(period.to) - 86_400_000))
      const name = format === 'journal' ? `${stem}-journal-${period.from}-to-${last}.csv` : `${stem}-statement-${period.from}-to-${last}.${format}`
      const file = new File(Paths.cache, name)
      if (file.exists) file.delete()
      file.create()
      file.write(new Uint8Array(await client.statementFile(agent, period.from, period.to, format)))
      await Sharing.shareAsync(file.uri, { mimeType: MIME[format], dialogTitle: name })
      setSaid(`Saved ${name}.`)
    } catch (err) {
      setSaid(refusalText(err))
    } finally {
      setPreparing(false)
    }
  }

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <Back home="/money" />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Headline>Activity</Headline>
        <MoneyLabel capability={AGENT_CREDIT} />
      </View>
      {tabs}
      <Body muted>
        {month === 'this' ? 'This month' : 'Last month'}: {monthName(period.from)}
      </Body>
      <MoneyLinks />
      <Pills label="Period" options={[['this', 'This month'], ['last', 'Last month']] as const} value={month} onChange={setMonth} />
      <Pills label="Agent" options={[[null, 'Every agent'], ...agents.map((a): [string, string] => [a.id, a.name])]} value={agent} onChange={setAgent} />
      <Pills label="Kind of line" options={ACTIVITY_KINDS.map((k, i): [number, string] => [i, k.label])} value={kindAt} onChange={setKindAt} />
      <Field label="Search" placeholder="Search" maxLength={200} value={q} onChangeText={setQ} />
      <LoadState loading={loading && !data} error={error} />
      {data && lines.length === 0 ? <Body muted>{data.lines.length > 0 ? 'No line matches.' : month === 'this' ? 'No money moved this month.' : 'No money moved last month.'}</Body> : null}
      {lines.length > 0 ? (
        <Card>
          {lines.map((l, i) => (
            <Landed key={l.posting_id} landed={landed(l.posting_id)}>
              <Row
                first={i === 0}
                title={l.label || l.memo || `${l.kind} · ${l.counterparty}`}
                sub={`${accountName(l.account)} · ${when(l.at)}`}
                right={<Amount micros={l.amount_ulxc} peg={peg} />}
              />
            </Landed>
          ))}
        </Card>
      ) : null}

      <Eyebrow>Download</Eyebrow>
      <Card>
        <Body muted>
          Download {who} statement for a period: the opening balance, every movement with its posting and entry, and the closing balance. Days are UTC; the last day is
          included. The journal imports into Xero or QuickBooks: each entry one balanced journal, each agent its cost centre.
        </Body>
        <Pills label={`File type of ${who} statement`} options={FORMATS} value={format} onChange={setFormat} />
        <Button primary label={preparing ? 'Preparing…' : 'Download'} disabled={preparing} onPress={() => void download()} />
        {said ? <Body muted>{said}</Body> : null}
      </Card>
    </Screen>
  )
}
