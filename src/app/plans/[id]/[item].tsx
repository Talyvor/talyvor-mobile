import type { Plan, PlanItem } from '@talyvor/bff-client'
import { router, useLocalSearchParams } from 'expo-router'
import { type ReactNode, useCallback, useRef, useState } from 'react'
import { Text, View } from 'react-native'

import { Icon, type IconName } from '@/components/icon'
import { Press } from '@/components/press'
import { failed, InThePlan, Picture, PlanBar, PlanShareSheet, priceText, useChoose } from '@/components/thread-services'
import { Body, Button, Card, LoadState, Screen, useLoad } from '@/components/ui'
import { clockAt, compareWith, dayMonth, stayLine, THEIRS_LINE } from '@/plan-services'
import { useSession } from '@/session'
import { agentColours, fonts, useTheme } from '@/theme'

// B69.30 — an option in full, as a full screen on the phone (talyvor-chat CHAT-DESIGN.md section 10, screen 15; the web's
// panel, suite B69.27): the picture, the name and where, the full price with taxes and fees in, what you pay, the terms,
// where it comes from and that Talyvor adds nothing to the price, "Put in the plan" (or "In the plan"), Compare, Share
// and Shortlist, and "Ask [Name] for", which goes back to the chat with its words in the message box. Every figure is
// Lens's (B69.3). Nothing here moves money.

/** The screen's title: what kind of thing it is. */
export function kindTitle(it: PlanItem): string {
  return ({ stays: 'A stay', flights: 'A flight', events: 'An event', tables: 'A table' } as Record<string, string>)[it.kind] ?? it.title
}

function Fact({ term, children, first }: { term: string; children: ReactNode; first?: boolean }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, minHeight: 48, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Text style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink2 }}>{term}</Text>
      <Text style={{ flexShrink: 1, textAlign: 'right', fontFamily: fonts.uiMedium, fontSize: 15, color: c.ink, fontVariant: ['tabular-nums'] }}>{children}</Text>
    </View>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const { c } = useTheme()
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 19, color: c.ink }}>
        {title}
      </Text>
      <Card white tight>
        {children}
      </Card>
    </View>
  )
}

const at = (t: string) => `${dayMonth(t)}, ${clockAt(t)}`

/** A service's tile: its initials on a tint of its colour with a ring, as the reference's .svct. Lens gives a service no
 * colour, so every service wears cobalt, the reference's own for its first. */
function ServiceTile({ name }: { name: string }) {
  const { c } = useTheme()
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
  return (
    <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: `${agentColours.cobalt}2E`, boxShadow: `inset 0 0 0 1.5px ${agentColours.cobalt}8C` }}>
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 13, color: c.ink }}>{letters}</Text>
    </View>
  )
}

/** One of the three buttons under "Put in the plan": its mark and its word, a third of the row each (.three .btn). */
function ThreeButton({ icon, label, accessibilityLabel, disabled, hint, onPress }: { icon: IconName; label: string; accessibilityLabel?: string; disabled?: boolean; hint?: string; onPress: () => void }) {
  const { c } = useTheme()
  return (
    <Press
      kind="round"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      accessibilityHint={disabled ? hint : undefined}
      disabled={disabled}
      onPress={onPress}
      style={{ flex: 1, height: 46, borderRadius: 23, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 6, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline === 'transparent' ? c.line : c.hairline}`, opacity: disabled ? 0.45 : 1 }}>
      <Icon name={icon} size={16} color={c.ink} />
      <Text numberOfLines={1} style={{ fontFamily: fonts.uiBold, fontSize: 13.5, color: c.ink }}>
        {label}
      </Text>
    </Press>
  )
}

export default function OptionScreen() {
  const { id, item } = useLocalSearchParams<{ id: string; item: string }>()
  const { client } = useSession()
  const { c } = useTheme()
  const load = useCallback(async () => {
    const [plans, book] = await Promise.all([client.plans(), client.book().catch(() => null)])
    const plan = plans.find((p) => p.id === id) ?? null
    const it = plan?.items?.find((x) => x.id === item) ?? null
    return plan && it ? { plan, it, agent: book?.agents?.find((a) => a.id === plan.agent_id) ?? null } : 'gone'
  }, [client, id, item])
  const { data, error, loading, reload } = useLoad(load)
  const { choose, busy, said } = useChoose(reload)
  const [sharing, setSharing] = useState<Plan | null>(null)
  const listing = useRef(false)
  const [listSaid, setListSaid] = useState('')
  const loaded = data && data !== 'gone' ? data : null

  const shortlist = async (it: PlanItem) => {
    if (listing.current) return
    listing.current = true
    setListSaid('')
    try {
      await client.setPlanItem(id, it.id, it.state === 'shortlisted' ? 'option' : 'shortlisted')
    } catch (err) {
      setListSaid(failed(err))
    } finally {
      listing.current = false
      reload()
    }
  }

  const it = loaded?.it
  const others = loaded ? compareWith(loaded.plan, loaded.it) : []
  const chosen = it?.state === 'chosen'
  const name = loaded?.agent?.name ?? 'your agent'
  const ask = (words: string) => loaded && router.navigate({ pathname: '/chats/[id]', params: { id: loaded.plan.agent_id, ask: words } })
  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <PlanBar title={it ? kindTitle(it) : ''} />
      <LoadState loading={loading && !data} error={error} />
      {data === 'gone' ? <Body muted>This option is no longer in the plan.</Body> : null}
      {loaded && it ? (
        <View testID="option-full" style={{ gap: 18 }}>
          <Picture it={it} height={190} radius={22} />
          <View style={{ gap: 2 }}>
            <Text style={{ fontFamily: fonts.display, fontSize: 26, color: c.ink }}>{it.title}</Text>
            {it.where ? <Text style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink2 }}>{it.where}</Text> : null}
          </View>
          <View style={{ gap: 2 }}>
            <Text testID="option-full-price" style={{ fontFamily: fonts.display, fontSize: 32, letterSpacing: -0.96, color: c.ink, fontVariant: ['tabular-nums'] }}>
              {priceText(it.price)}
            </Text>
            <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>{stayLine(it)}</Text>
          </View>
          <Section title="What you pay">
            <Fact first term="Total, taxes and fees in">
              {priceText(it.price)}
            </Fact>
          </Section>
          <Section title="The terms">
            <Fact first term="Cancelling">
              {it.cancellable_until ? `Free until ${at(it.cancellable_until)}` : 'No refund'}
            </Fact>
            {it.from ? <Fact term="From">{at(it.from)}</Fact> : null}
            {it.to ? <Fact term="Until">{at(it.to)}</Fact> : null}
            {it.holds_until ? <Fact term="This price holds until">{at(it.holds_until)}</Fact> : null}
          </Section>
          <View testID="option-theirs" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 20, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: c.cloud }}>
            <ServiceTile name={it.source} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>{`From ${it.source}`}</Text>
              <Text style={{ fontFamily: fonts.ui, fontSize: 13.5, color: c.ink2 }}>{THEIRS_LINE}</Text>
            </View>
          </View>
          {chosen ? <InThePlan outlined /> : <Button primary label="Put in the plan" disabled={busy} hint="Choosing…" onPress={() => void choose(id, it.id, others.filter((x) => x.state === 'chosen').map((x) => x.id))} />}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <ThreeButton icon="swap" label="Compare" disabled={!others.length} hint="Nothing of its kind to compare with yet" onPress={() => router.push({ pathname: '/plans/[id]/compare', params: { id, a: it.id } })} />
            <ThreeButton icon="share" label="Share" onPress={() => setSharing(loaded.plan)} />
            {chosen ? null : <ThreeButton icon={it.state === 'shortlisted' ? 'approvals' : 'heart'} label={it.state === 'shortlisted' ? 'Shortlisted' : 'Shortlist'} accessibilityLabel={it.state === 'shortlisted' ? 'Shortlisted, take it off' : 'Shortlist'} onPress={() => void shortlist(it)} />}
          </View>
          {said || listSaid ? <Body style={{ color: c.danger }}>{said || listSaid}</Body> : null}
          <View style={{ gap: 10 }}>
            <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 19, color: c.ink }}>{`Ask ${name} for`}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(
                [
                  ['Cheaper', `Find me something cheaper than ${it.title}.`],
                  ['Better rated', `Find me something better rated than ${it.title}.`],
                ] as const
              ).map(([pill, words]) => (
                <Press key={pill} kind="round" accessibilityRole="button" accessibilityLabel={`Ask ${name} for ${pill.toLowerCase()}`} onPress={() => ask(words)} style={{ height: 44, justifyContent: 'center', borderRadius: 22, paddingHorizontal: 16, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline === 'transparent' ? c.line : c.hairline}` }}>
                  <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink }}>{pill}</Text>
                </Press>
              ))}
            </View>
          </View>
        </View>
      ) : null}
      <PlanShareSheet plan={sharing} onClose={() => setSharing(null)} />
    </Screen>
  )
}
