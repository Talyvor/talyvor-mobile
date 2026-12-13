import type { PlanItem } from '@talyvor/bff-client'
import { useLocalSearchParams } from 'expo-router'
import { type ReactNode, useCallback, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'

import { Icon } from '@/components/icon'
import { Press } from '@/components/press'
import { ButtonsOnCard, InThePlan, OnSolid, Picture, PlanBar, priceText, useChoose } from '@/components/thread-services'
import { Body, Button, LoadState, Screen, useLoad } from '@/components/ui'
import { betterCancelling, compareWith, dayMonth } from '@/plan-services'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// B69.30 — two side by side (talyvor-chat CHAT-DESIGN.md section 10, screen 15, `compare`), as the web's B69.27: a switch
// for the second, the two cards with the one in the plan ringed, then each fact with a tick on the better value, from
// Lens's comparison (B69.3). Choosing here changes the plan. "A tick marks the better of the two on that line."

export default function CompareScreen() {
  const { id, a } = useLocalSearchParams<{ id: string; a: string }>()
  const { client } = useSession()
  const { c } = useTheme()
  const [second, setSecond] = useState<string | null>(null)
  const load = useCallback(async () => {
    const plan = (await client.plans()).find((p) => p.id === id) ?? null
    const first = plan?.items?.find((x) => x.id === a) ?? null
    if (!plan || !first) return 'gone' as const
    const others = compareWith(plan, first)
    const b = (second && others.some((x) => x.id === second) ? second : others[0]?.id) ?? ''
    return { others, b, cmp: b ? await client.comparePlanItems(id, a, b) : null }
  }, [client, id, a, second])
  const { data, error, loading, reload } = useLoad(load)
  const { choose, busy, said } = useChoose(reload)
  const loaded = data && data !== 'gone' ? data : null
  const cmp = loaded?.cmp
  const better = cmp ? betterCancelling(cmp.a, cmp.b) : ''

  const side = (it: PlanItem, other: PlanItem) => {
    const chosen = it.state === 'chosen'
    return (
      <View testID="compare-card" style={{ flex: 1, minWidth: 0, borderRadius: 20, paddingTop: 8, paddingHorizontal: 8, paddingBottom: 10, gap: 3, backgroundColor: c.page, boxShadow: chosen ? `0 0 0 2px ${c.ink}` : `0 0 0 1px ${c.line}` }}>
        <View style={{ marginBottom: 4 }}>
          <Picture it={it} height={84} radius={14} />
        </View>
        <Text numberOfLines={2} style={{ paddingHorizontal: 4, fontFamily: fonts.uiBold, fontSize: 15, color: c.ink }}>
          {it.title}
        </Text>
        <Text style={{ paddingHorizontal: 4, fontFamily: fonts.display, fontSize: 21, color: c.ink, fontVariant: ['tabular-nums'] }}>{priceText(it.price)}</Text>
        <View style={{ paddingTop: 6 }}>
          <ButtonsOnCard>{chosen ? <InThePlan /> : <Button variant="secondary" label="Choose" accessibilityLabel={`Choose ${it.title}`} disabled={busy} hint="Choosing…" onPress={() => void choose(id, it.id, other.state === 'chosen' ? [other.id] : [])} />}</ButtonsOnCard>
        </View>
      </View>
    )
  }
  const row = (term: string, av: ReactNode, bv: ReactNode, best: 'a' | 'b' | '', first?: boolean) => {
    const cell = (v: ReactNode, on: boolean) => (
      <View testID={on ? 'compare-better' : undefined} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {on ? <Icon name="approvals" size={16} color={c.ink} /> : null}
        <Text style={{ flexShrink: 1, fontFamily: on ? fonts.uiBold : fonts.ui, fontSize: 15, color: on ? c.ink : c.ink2, fontVariant: ['tabular-nums'] }}>{v}</Text>
      </View>
    )
    return (
      <View testID="compare-fact" style={{ gap: 4, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
        <Text style={{ fontFamily: fonts.uiMedium, fontSize: 13, color: c.ink2 }}>{term}</Text>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {cell(av, best === 'a')}
          {cell(bv, best === 'b')}
        </View>
      </View>
    )
  }
  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <PlanBar title="Compare" />
      <LoadState loading={loading && !data} error={error} />
      {data === 'gone' ? <Body muted>This option is no longer in the plan.</Body> : null}
      {loaded && loaded.others.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="Compare with" contentContainerStyle={{ gap: 6, padding: 4, borderRadius: 26, backgroundColor: c.card }}>
          {loaded.others.map((x) => {
            const on = x.id === loaded.b
            return (
              <Press key={x.id} kind="round" accessibilityRole="button" accessibilityLabel={`Compare with ${x.title}`} accessibilityState={{ selected: on }} onPress={() => setSecond(x.id)} style={{ height: 44, justifyContent: 'center', borderRadius: 22, paddingHorizontal: 16, backgroundColor: on ? c.primary : 'transparent' }}>
                <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: on ? c.onPrimary : c.ink }}>{x.title}</Text>
              </Press>
            )
          })}
        </ScrollView>
      ) : null}
      {loaded && !cmp ? <Body muted>Nothing of its kind to compare with yet.</Body> : null}
      {cmp ? (
        <View testID="compare" style={{ gap: 14 }}>
          <OnSolid>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {side(cmp.a, cmp.b)}
              {side(cmp.b, cmp.a)}
            </View>
          </OnSolid>
          <View style={{ borderRadius: 20, paddingHorizontal: 14, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
            {row('Total, taxes and fees in', priceText(cmp.a.price), priceText(cmp.b.price), cmp.cheaper, true)}
            {row('Cancelling', cmp.a.cancellable_until ? `Free until ${dayMonth(cmp.a.cancellable_until)}` : 'No refund', cmp.b.cancellable_until ? `Free until ${dayMonth(cmp.b.cancellable_until)}` : 'No refund', better)}
            {row('From', cmp.a.source, cmp.b.source, '')}
          </View>
          <Body muted>A tick marks the better of the two on that line.</Body>
        </View>
      ) : null}
      {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
    </Screen>
  )
}
