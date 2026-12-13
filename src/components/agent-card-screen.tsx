import { agentCurrency, CURRENCY_WORDS, formatMinor, heldIn, heldMinor, type Agent, type AgentRules, type AgentSummary, type MinorLimit, type WorkspaceVerification } from '@talyvor/bff-client'
import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

import { fonts, useTheme } from '../theme'
import { ItsServices } from './agent-services'
import { Face } from './face'
import { HOME_MONEY } from './home'
import { Icon, type IconName } from './icon'
import { MoneyLabel } from './money-label'
import { Back, Body, Button, Card, Row } from './ui'

// B68.18 — the agent card, screen 3 of Talyvor Chat on the phone (CHAT-DESIGN.md section 8, as the web's B68.11), opened
// from the agent's name in its chat's header: its face, name, the "AI agent" label and its state; who owns it, its own
// account and its own card, all from Lens's records (Lens keeps no "Built by" or "Runs on" for an agent, so those are left
// out, never made up); its four limits with Change; three rules as rows; then its page and Pause.

/** The four limits the card shows, in the design's words. */
export const CARD_LIMITS = [
  ['max_per_payment_minor', 'Per payment'],
  ['daily_limit_minor', 'Per day'],
  ['monthly_limit_minor', 'Per month'],
  ['approval_above_minor', 'Asks its owner above'],
] as const satisfies readonly (readonly [MinorLimit, string])[]

export const CARD_RULES: readonly { icon: IconName; title: string; sub: string }[] = [
  { icon: 'user', title: 'Takes money instructions only from its owner', sub: 'Anyone else who asks it to pay is refused' },
  { icon: 'shield', title: 'Sees only the chats it was added to', sub: 'Everyone in a chat sees when it joins or leaves' },
  { icon: 'lock', title: 'Can’t remove its label', sub: 'It always shows as an AI agent, with its owner’s name' },
]

/** The owner as Talyvor checked them: the name an identity check confirmed, with the identity mark, or else the
 * workspace's name with none. */
export function ownerOf(verification: WorkspaceVerification | null, workspace: string): { name: string; checked: boolean } {
  const person = (verification?.checks ?? []).find((c) => c.subject === 'person' && c.status === 'completed' && !!c.verified_name)
  return person?.verified_name ? { name: person.verified_name, checked: true } : { name: workspace, checked: false }
}

/** `id` keys a fact whose label may repeat (a Room's payouts, one per member and payout). */
export type Fact = { label: string; value: ReactNode; words: string; id?: string }

export function Facts({ rows, testID }: { rows: Fact[]; testID: string }) {
  const { c } = useTheme()
  return (
    <View testID={testID} style={{ backgroundColor: c.card, borderRadius: 18, paddingHorizontal: 16, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      {rows.map(({ label, value, words, id }, i) => (
        <View key={id ?? label} accessible accessibilityLabel={`${label}: ${words}`} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, paddingVertical: 13, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
          <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink3 }}>{label}</Text>
          {typeof value === 'string' ? <Text style={{ flexShrink: 1, textAlign: 'right', fontFamily: fonts.uiMedium, fontSize: 14, color: c.ink, fontVariant: ['tabular-nums'] }}>{value}</Text> : value}
        </View>
      ))}
    </View>
  )
}

export function SectionHead({ title, change }: { title: string; change?: { label: string; onPress: () => void } }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
      <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 20, color: c.ink }}>
        {title}
      </Text>
      {change ? (
        <Pressable accessibilityRole="link" accessibilityLabel={change.label} onPress={change.onPress} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ fontFamily: fonts.uiMedium, fontSize: 15, color: c.ink2 }}>Change</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

/** "€600.00 · pays in euros": what its own accounts hold, and the currency it pays in. */
export function accountWords(agent: Agent, held: { currency: string; minor: number }[]): string {
  const pays = agentCurrency(agent)
  const sums = held.length ? held.map((h) => formatMinor(h.minor, h.currency)).join(' and ') : formatMinor(0, pays ?? 'USD')
  return pays && CURRENCY_WORDS[pays] ? `${sums} · pays in ${CURRENCY_WORDS[pays]}` : sums
}

export function AgentCardView({
  summary,
  rules,
  peg,
  held,
  owner,
  busy,
  said,
  onPause,
}: {
  summary: AgentSummary
  rules: AgentRules
  peg: number | null
  held: { currency: string; minor: number }[]
  owner: { name: string; checked: boolean }
  busy: boolean
  said: string
  onPause: () => void
}) {
  const { c } = useTheme()
  const { agent, card } = summary
  const paused = !!agent.paused_at || !!summary.all_paused_at
  const limit = (f: MinorLimit) => {
    const v = peg || rules.currency ? heldMinor(rules, f, peg ?? 0) : 0
    return v > 0 ? formatMinor(v, heldIn(rules)) : 'No limit'
  }
  const ownerName = `${owner.name} (you)`
  const facts: Fact[] = [
    {
      label: 'Owner',
      words: owner.checked ? `${ownerName}, identity checked` : ownerName,
      value: (
        <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ flexShrink: 1, textAlign: 'right', fontFamily: fonts.uiMedium, fontSize: 14, color: c.ink }}>{ownerName}</Text>
          {owner.checked ? (
            <View testID="acard-owner-checked">
              <Icon name="shield" size={14} color={c.ink2} />
            </View>
          ) : null}
        </View>
      ),
    },
    { label: 'Its own account', value: accountWords(agent, held), words: accountWords(agent, held) },
  ]
  // Its card only when Lens holds one: a card it doesn't have is left out.
  if (card.status === 'active' || card.status === 'frozen') facts.push({ label: 'Its own card', value: `Virtual · ${card.status}`, words: `Virtual · ${card.status}` })
  const state = paused ? 'Paused' : 'Running'

  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
        <Back home="/" />
        <MoneyLabel capability={HOME_MONEY} />
      </View>
      <View testID="acard-hero" style={{ alignItems: 'center', gap: 6, paddingTop: 6, paddingBottom: 4 }}>
        <Face agent={agent} state={paused ? 'asleep' : 'happy'} size={96} />
        <Text accessibilityRole="header" style={{ marginTop: 6, fontFamily: fonts.display, fontSize: 26, color: c.ink }}>
          {agent.name}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View testID="acard-ai-label" style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: c.cloud, boxShadow: `inset 0 0 0 1px ${c.frostLine}` }}>
            <Icon name="agents" size={15} color={c.ink} />
            <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: c.ink }}>AI agent</Text>
          </View>
          <Text style={{ fontFamily: fonts.ui, fontSize: 16, color: c.ink }}>{`Your agent · ${state}`}</Text>
        </View>
      </View>
      <Facts testID="acard-facts" rows={facts} />

      <SectionHead title="Its limits" change={{ label: `Change ${agent.name}’s limits`, onPress: () => router.navigate('/cards') }} />
      <Facts testID="acard-limits" rows={CARD_LIMITS.map(([f, label]) => ({ label, value: limit(f), words: limit(f) }))} />

      <ItsServices agent={agent} />

      <SectionHead title="What it can and can’t do" />
      <Card testID="acard-rules">
        {CARD_RULES.map((r, i) => (
          <Row
            key={r.title}
            first={i === 0}
            left={
              <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
                <Icon name={r.icon} size={18} color={c.ink} />
              </View>
            }
            title={r.title}
            sub={r.sub}
          />
        ))}
      </Card>

      <Button primary label="Money, rules and payments" onPress={() => router.push({ pathname: '/agents/[id]', params: { id: agent.id } })} />
      {paused ? (
        // Resuming loosens what it may do, so it is signed on its page as today.
        <Button variant="secondary" icon="faceid" label={`Resume ${agent.name}`} onPress={() => router.push({ pathname: '/agents/[id]', params: { id: agent.id, open: 'resume' } })} />
      ) : (
        <Button variant="secondary" icon="pause" label={`Pause ${agent.name}`} disabled={busy} onPress={onPause} />
      )}
      {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
    </>
  )
}
