import { formatMinor, type PublicPlan } from '@talyvor/bff-client'
import { Image } from 'expo-image'
import * as WebBrowser from 'expo-web-browser'
import { Text, View } from 'react-native'

import { clock } from './agent-thread'
import { Icon } from './icon'
import { Press } from './press'
import { OnSolid } from './thread-services'
import { KIND_ICON, planDates, planLink } from '../plan-services'
import type { PlanRead } from '../plan-live'
import { fonts, useTheme } from '../theme'

// B69.38 — the live card of a shared plan in a chat with a person (talyvor-chat CHAT-DESIGN.md section 10, screen 16): a
// solid card on the side of whoever shared it, drawn only from Lens's read of the plan's link (B69.4), which is what the
// page outside Talyvor shows: "Plan · live", the picture, the title, what is in it, "Each person" when Prices is on, "In
// so far" when Who is going is on, and "Open the plan". Joining and paying from it wait for a plan in a group (B69.36).
// A link switched off is "No longer shared". Nothing here moves money, so nothing here is tangerine.
// B57.268 — in Pocket: the reference's .mcard.plan.live (chat3.css, chat4.css): 318 wide on the page plane with its
// hairline ring, 8 between its parts, the picture 104 high (.pic.wide), the title 19, the line and the facts at the
// card's own sizes, "Open the plan" as .btn.sec (cloud-2, 44 high) and the time with its ticks on my side. The chip
// "Not booked yet" waits for the public read to say whether the plan is booked (B69.47).

/** The line under the card (CHAT-DESIGN.md section 10, screen 16, its second sentence: joining and paying wait). */
export const LIVE_LINE = 'It changes when the plan changes.'

/** "Fri 11 to Sun 13 December · Maison Verre, Nova Quartet": the plan's dates and what is chosen in it. */
export function inItLine(plan: PublicPlan): string {
  const chosen = (plan.items ?? []).filter((i) => i.chosen).map((i) => i.title)
  return [planDates(plan.days ?? []), chosen.join(', ')].filter(Boolean).join(' · ')
}

function Fact({ term, value, first, testID }: { term: string; value: string; first?: boolean; testID: string }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 9, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3 }}>{term}</Text>
      <Text testID={testID} style={{ flexShrink: 1, maxWidth: '62%', textAlign: 'right', fontFamily: fonts.uiBold, fontSize: 13, color: c.ink, fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
    </View>
  )
}

/** The reference's .pic.wide. */
const PICTURE_HIGH = 104

function PlanPicture({ plan }: { plan: PublicPlan }) {
  const { c } = useTheme()
  const chosen = (plan.items ?? []).filter((i) => i.chosen)
  const pictured = chosen.find((i) => i.picture_url?.startsWith('https://'))
  return (
    <View testID="live-plan-picture-place" style={{ width: '100%', height: PICTURE_HIGH, borderRadius: 14, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      {pictured ? (
        <Image testID="live-plan-picture" source={{ uri: pictured.picture_url }} accessible={false} contentFit="cover" style={{ width: '100%', height: PICTURE_HIGH }} />
      ) : (
        <Icon name={KIND_ICON[chosen[0]?.kind ?? ''] ?? 'doc'} size={28} color={c.ink3} />
      )}
    </View>
  )
}

/** The card, or "No longer shared" once its link is off. `mine` puts it on my side. */
export function LivePlanCard({ token, read, mine, at }: { token: string; read: PlanRead; mine: boolean; at: string }) {
  return (
    <OnSolid>
      <CardBody token={token} read={read} mine={mine} at={at} />
    </OnSolid>
  )
}

/** The card's top line (.mh .mk): the plan's mark and its words in capitals. */
function Head({ words }: { words: string }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Icon name="doc" size={16} color={c.ink2} />
      <Text style={{ flex: 1, fontFamily: fonts.uiBold, fontSize: 12, letterSpacing: 0.48, color: c.ink2 }}>{words}</Text>
    </View>
  )
}

/** The time under the card (.tmrow), and on my side the two ticks of a message sent. */
function TimeRow({ at, mine }: { at: string; mine: boolean }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Text style={{ fontFamily: fonts.uiMedium, fontSize: 11.5, color: c.ink2, fontVariant: ['tabular-nums'] }}>{clock(at)}</Text>
      {mine ? (
        <View accessible accessibilityLabel="Sent">
          <Icon name="ticks" size={14} color={c.ink2} />
        </View>
      ) : null}
    </View>
  )
}

function CardBody({ token, read, mine, at }: { token: string; read: PlanRead; mine: boolean; at: string }) {
  const { c } = useTheme()
  const frame = {
    alignSelf: mine ? 'flex-end' : 'flex-start',
    width: 318,
    maxWidth: '88%',
    borderRadius: 22,
    paddingTop: 12,
    paddingHorizontal: 14,
    paddingBottom: 14,
    gap: 8,
    backgroundColor: c.page,
    boxShadow: `0 0 0 1px ${c.line}, 0 16px 32px -24px rgba(17,18,22,0.5)`,
  } as const
  if ('off' in read)
    return (
      <View testID="live-plan-off" style={frame}>
        <Head words="PLAN" />
        <View style={{ gap: 2 }}>
          <Text style={{ fontFamily: fonts.display, fontSize: 19, color: c.ink }}>No longer shared</Text>
          <Text style={{ fontFamily: fonts.ui, fontSize: 13, lineHeight: 18, color: c.ink2 }}>The owner switched the link off.</Text>
        </View>
        <TimeRow at={at} mine={mine} />
      </View>
    )
  const { plan } = read
  const line = inItLine(plan)
  const totals = plan.totals ?? []
  return (
    <View testID="live-plan-card" accessibilityLabel={`Plan, live: ${plan.title}`} style={frame}>
      <Head words="PLAN · LIVE" />
      <PlanPicture plan={plan} />
      <Text testID="live-plan-title" style={{ fontFamily: fonts.display, fontSize: 19, lineHeight: 22, letterSpacing: -0.38, color: c.ink }}>
        {plan.title}
      </Text>
      {line ? (
        <Text testID="live-plan-line" style={{ marginTop: -4, fontFamily: fonts.ui, fontSize: 13, lineHeight: 18, color: c.ink3 }}>
          {line}
        </Text>
      ) : null}
      {totals.length || plan.shared_by ? (
        <View testID="live-plan-facts" style={{ marginVertical: 2, borderRadius: 14, paddingHorizontal: 12, backgroundColor: c.cloud }}>
          {totals.map((t, i) => (
            <Fact key={t.currency} first={i === 0} term="Each person" value={formatMinor(t.each_person_minor, t.currency)} testID="live-plan-each" />
          ))}
          {plan.shared_by ? <Fact first={!totals.length} term="In so far" value={plan.shared_by} testID="live-plan-in" /> : null}
        </View>
      ) : null}
      <Press
        accessibilityRole="button"
        testID="live-plan-open"
        ripple="ink"
        radius={22}
        onPress={() => void WebBrowser.openBrowserAsync(planLink(token))}
        style={({ pressed }) => [{ height: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }, pressed && { opacity: 0.6 }]}>
        <Text style={{ fontFamily: fonts.uiBold, fontSize: 14.5, color: c.ink }}>Open the plan</Text>
      </Press>
      <Text style={{ fontFamily: fonts.ui, fontSize: 13, lineHeight: 18, color: c.ink2 }}>{LIVE_LINE}</Text>
      <TimeRow at={at} mine={mine} />
    </View>
  )
}
