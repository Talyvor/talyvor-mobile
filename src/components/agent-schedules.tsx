import { amountMinor, dollarsText, formatLXC, formatMinor, parseDollars, type Agent, type AgentSchedule, type OutsidePayee, type ScheduleEdit } from '@talyvor/bff-client'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { biometricName, createScheduleSigned, editScheduleSigned, resumeScheduleSigned, scheduleRefusal } from '../keys'
import { useSession } from '../session'
import { outcome, type SoundName } from '../sound'
import { fonts, useTheme } from '../theme'
import { Choices } from './account-requests'
import { Face } from './face'
import { Icon } from './icon'
import { BottomSheet } from './pay-sheet'
import { Body, Button, Card, Chip, Eyebrow, Field, Headline, Row } from './ui'

// B28.481 — an agent's scheduled payments on the phone, the web's (talyvor-suite AgentBank.tsx Schedules, B28.77 and
// B28.480) with its words: each schedule this agent pays, to another agent or (B30.18) a saved payee, with Edit, Pause or
// Resume and Stop, and Set up a scheduled payment to another of the owner's agents. Once the workspace has a key, Lens
// takes creating one, an edit that lets it pay more and resuming one only signed (Lens B28.477): this phone signs each
// with Face ID or a fingerprint over the challenge for exactly that change (keys.ts). Pausing, stopping and an edit that
// only tightens it are sent at once. Schedules that pay a marketplace listing are the parked marketplace's and are not
// drawn here.

const EVERY: readonly [AgentSchedule['every'], string][] = [
  ['hour', 'Every hour'],
  ['day', 'Every day'],
  ['week', 'Every week'],
  ['month', 'Every month'],
]
const everyText = (e: AgentSchedule['every']) => (EVERY.find(([v]) => v === e)?.[1] ?? e).toLowerCase()
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** A standing order's amount is in its currency's minor units; one to another agent is µLXC, shown in dollars. */
const isOrder = (sc: AgentSchedule) => !!sc.to_payee_id

/** What this agent pays on a schedule: running or paused, not stopped, and not a marketplace listing's. */
const mineOf = (agentId: string, schedules: AgentSchedule[]) => schedules.filter((sc) => sc.from_agent_id === agentId && sc.active && !sc.to_listing_id)

/** B57.253 — the agent page's Scheduled payments row says what it pays, as the reference's row does ("Research pays
 * nothing on a schedule"); null while the list could not be read, and the row keeps its own line. */
export function schedulesLine(agent: { id: string; name: string }, schedules: AgentSchedule[] | null | undefined): string | null {
  if (!schedules) return null
  const n = mineOf(agent.id, schedules).length
  return n === 0 ? `${agent.name} pays nothing on a schedule` : n === 1 ? '1 scheduled payment' : `${n} scheduled payments`
}

/** Pocket's .kindico on a white card: a schedule's mark in a 38 tile on cloud. */
function KindIco({ testID }: { testID: string }) {
  const { c } = useTheme()
  return (
    <View testID={testID} style={{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
      <Icon name="clock" size={20} color={c.ink} />
    </View>
  )
}

export function AgentSchedules({
  agent,
  agents,
  payees,
  schedules,
  signs,
  onChanged,
}: {
  agent: { id: string; name: string; colour?: string; face?: string }
  agents: Agent[]
  payees: OutsidePayee[]
  schedules: AgentSchedule[]
  /** this phone's key signs for the workspace */
  signs: boolean
  onChanged: () => void
}) {
  const { peg } = useSession()
  const { c } = useTheme()
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const others = agents.filter((a) => a.id !== agent.id && !a.archived_at)
  const mine = mineOf(agent.id, schedules)
  const payeeOf = (sc: AgentSchedule) =>
    isOrder(sc) ? (payees.find((p) => p.id === sc.to_payee_id)?.name ?? 'a saved payee') : (agents.find((a) => a.id === sc.to_agent_id)?.name ?? 'another agent')
  const amountOf = (sc: AgentSchedule) => (isOrder(sc) ? formatMinor(sc.amount_minor ?? 0, sc.currency ?? 'USD') : formatLXC(sc.amount_ulxc, peg))
  const chosen = mine.find((sc) => sc.id === open)

  return (
    <>
      {/* B57.253 — headed as the reference's agent page is: its face, the title, and a .faint.sm line under it. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Face agent={agent} size={48} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Headline style={{ fontSize: 28, lineHeight: 31 }}>{`${agent.name}’s scheduled payments`}</Headline>
          <Text style={{ fontFamily: fonts.ui, fontSize: 13, lineHeight: 18, color: c.ink2, marginTop: 2 }}>{`Each payment is judged by ${agent.name}’s rules.`}</Text>
        </View>
      </View>
      <Card white testID="agent-schedules">
        {mine.length === 0 ? <Text style={{ fontFamily: fonts.ui, fontSize: 13, lineHeight: 18, color: c.ink3 }}>{`${agent.name} pays nothing on a schedule.`}</Text> : null}
        {mine.map((sc, i) => (
          <Row
            key={sc.id}
            first={i === 0}
            left={<KindIco testID={`schedule-kind-${sc.id}`} />}
            title={`Pays ${payeeOf(sc)} ${amountOf(sc)} ${everyText(sc.every)}`}
            sub={`${sc.paused ? 'Paused: nothing is paid until you resume it' : `Next ${when(sc.next_run_at)}`}${sc.memo ? ` · ${sc.memo}` : ''}`}
            right={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {sc.paused ? <Chip tone="paused">Paused</Chip> : null}
                <View testID={`schedule-chev-${sc.id}`}>
                  <Icon name="chev" color={c.ink3} />
                </View>
              </View>
            }
            onPress={() => setOpen(sc.id)}
          />
        ))}
      </Card>
      <Button
        primary
        label="Set up a scheduled payment"
        disabled={others.length === 0}
        hint={`Add another agent for ${agent.name} to pay first.`}
        onPress={() => setCreating(true)}
      />
      <BottomSheet visible={!!chosen} onClose={() => setOpen(null)} testID="schedule-sheet">
        {chosen ? (
          <ScheduleSheet
            key={chosen.id}
            sc={chosen}
            title={`Pays ${payeeOf(chosen)} ${amountOf(chosen)} ${everyText(chosen.every)}`}
            others={others}
            signs={signs}
            done={() => {
              setOpen(null)
              onChanged()
            }}
          />
        ) : null}
      </BottomSheet>
      <BottomSheet visible={creating} onClose={() => setCreating(false)} testID="schedule-new">
        {creating ? (
          <NewSchedule
            agent={agent}
            others={others}
            signs={signs}
            done={() => {
              setCreating(false)
              onChanged()
            }}
          />
        ) : null}
      </BottomSheet>
    </>
  )
}

/** One schedule: Edit, Pause or Resume, and Stop. Resuming is signed; pausing and stopping are not. */
function ScheduleSheet({ sc, title, others, signs, done }: { sc: AgentSchedule; title: string; others: Agent[]; signs: boolean; done: () => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const act = async (write: () => Promise<unknown>, sound: SoundName) => {
    setBusy(true)
    setSaid('')
    try {
      await write()
      outcome(sound)
      done()
    } catch (err) {
      setSaid(scheduleRefusal(err))
    } finally {
      setBusy(false)
    }
  }
  if (editing) return <EditSchedule sc={sc} others={others} signs={signs} done={done} cancel={() => setEditing(false)} />
  return (
    <View style={{ gap: 12 }}>
      <Eyebrow>Scheduled payment</Eyebrow>
      <Headline>{title}</Headline>
      <Body muted>{sc.paused ? 'Paused: nothing is paid until you resume it.' : `Next ${when(sc.next_run_at)}.`}</Body>
      <Button label="Edit" variant="secondary" disabled={busy} onPress={() => setEditing(true)} />
      {sc.paused ? (
        <Button
          primary
          icon={signs ? 'faceid' : undefined}
          label={signs ? `Resume with ${biometricName}` : 'Resume'}
          disabled={busy}
          hint="Resuming…"
          onPress={() => void act(() => resumeScheduleSigned(client, sc.id, `Resume this scheduled payment: ${title}`), 'resume')}
        />
      ) : (
        <Button label="Pause" variant="secondary" disabled={busy} hint="Pausing…" onPress={() => void act(() => client.pauseSchedule(sc.id), 'pause')} />
      )}
      <Button label="Stop" variant="soft-danger" disabled={busy} hint="Stopping…" onPress={() => void act(() => client.stopSchedule(sc.id), 'moved')} />
      {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
    </View>
  )
}

/** The owner changes a schedule in place (Lens B28.347): who it pays (another agent; a standing order keeps its payee),
 * the amount, how often and the memo. An edit that lets it pay more is signed. */
function EditSchedule({ sc, others, signs, done, cancel }: { sc: AgentSchedule; others: Agent[]; signs: boolean; done: () => void; cancel: () => void }) {
  const { client, peg } = useSession()
  const { c } = useTheme()
  const order = isOrder(sc)
  const currency = sc.currency ?? 'USD'
  const [to, setTo] = useState(sc.to_agent_id)
  const [amount, setAmount] = useState(order ? String((sc.amount_minor ?? 0) / (currency === 'USDC' ? 1e6 : 100)) : dollarsText(sc.amount_ulxc, peg))
  const [every, setEvery] = useState<AgentSchedule['every']>(sc.every)
  const [memo, setMemo] = useState(sc.memo ?? '')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const typed = order ? amountMinor(amount, currency) : parseDollars(amount, peg)
  const edit: ScheduleEdit = {
    ...(order ? { amount_minor: typed ?? 0 } : { to_agent_id: to, amount_ulxc: typed ?? 0 }),
    every,
    memo: memo.trim(),
  }
  const save = async () => {
    setBusy(true)
    setSaid('')
    try {
      await editScheduleSigned(client, sc, edit, 'Change this scheduled payment')
      outcome('moved')
      done()
    } catch (err) {
      setSaid(scheduleRefusal(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={{ gap: 12 }} testID={`schedule-edit-${sc.id}`}>
      <Eyebrow>Edit</Eyebrow>
      {order ? null : <Choices label="Who it pays" options={others.map((a) => [a.id, a.name] as [string, string])} value={to} onChange={setTo} />}
      <Field label={order ? `Amount in ${currency}` : 'Amount in dollars'} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} placeholder="0" />
      <Choices label="How often" options={EVERY} value={every} onChange={setEvery} />
      <Field label="Memo" value={memo} onChangeText={setMemo} placeholder="Memo" />
      <Button
        primary
        icon={signs ? 'faceid' : undefined}
        label={signs ? `Save with ${biometricName}` : 'Save'}
        disabled={busy || typed === null}
        hint={typed === null ? 'Type an amount first.' : 'Saving…'}
        onPress={() => void save()}
      />
      <Button label="Cancel" variant="secondary" disabled={busy} onPress={cancel} />
      {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
    </View>
  )
}

/** A new schedule: this agent pays another of the owner's agents every hour, day, week or month, from its next tick. */
function NewSchedule({ agent, others, signs, done }: { agent: { id: string; name: string }; others: Agent[]; signs: boolean; done: () => void }) {
  const { client, peg } = useSession()
  const { c } = useTheme()
  const [to, setTo] = useState(others[0]?.id ?? '')
  const [amount, setAmount] = useState('')
  const [every, setEvery] = useState<AgentSchedule['every']>('week')
  const [memo, setMemo] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const micros = parseDollars(amount, peg)
  const schedule = async () => {
    if (micros === null || to === '') return
    setBusy(true)
    setSaid('')
    try {
      const name = others.find((a) => a.id === to)?.name ?? 'another agent'
      await createScheduleSigned(client, agent.id, { to_agent_id: to, amount_ulxc: micros, memo: memo.trim(), every }, `${agent.name} pays ${name} ${formatLXC(micros, peg)} ${everyText(every)}`)
      outcome('moved')
      done()
    } catch (err) {
      setSaid(scheduleRefusal(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={{ gap: 12 }}>
      <Eyebrow>Scheduled payment</Eyebrow>
      <Headline>Set up a scheduled payment</Headline>
      <Choices label={`Who ${agent.name} pays on a schedule`} options={others.map((a) => [a.id, a.name] as [string, string])} value={to} onChange={setTo} />
      <Field label={`Scheduled amount in dollars for ${agent.name}`} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} placeholder="0" />
      {micros !== null ? <Body muted>{`${formatLXC(micros, peg)} ${everyText(every)}`}</Body> : null}
      <Choices label={`How often ${agent.name} pays`} options={EVERY} value={every} onChange={setEvery} />
      <Field label={`Memo for ${agent.name}’s scheduled payment`} value={memo} onChangeText={setMemo} placeholder="Memo" />
      <Button
        primary
        icon={signs ? 'faceid' : undefined}
        label={signs ? `Schedule with ${biometricName}` : 'Schedule'}
        disabled={busy || micros === null || to === ''}
        hint={micros === null ? 'Type an amount in dollars first.' : 'Scheduling…'}
        onPress={() => void schedule()}
      />
      {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
    </View>
  )
}
