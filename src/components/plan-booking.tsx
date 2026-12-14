import { formatMinor, type Plan } from '@talyvor/bff-client'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { type PlanPart, planParts } from '../plan-booking'
import { fonts, useTheme } from '../theme'
import { Icon } from './icon'
import { Press } from './press'
import { OnSolid } from './thread-services'
import { Chip } from './ui'

// plan-booking.tsx — B69.34: the solid card for a plan with no protected service (talyvor-chat CHAT-DESIGN.md section 9's
// "With no protected service", with section 10's three parts), as the web's B69.32 draws it: "Trip protection", "Not
// connected yet", its line and two sentences, then each part with its price. Choosing a part puts the ask in the message
// box for the owner to send: a part inside the agent's rules is booked with its receipt, a part above them brings its
// request. Once a part is booked the card goes, and the plan card says what is booked and what is the owner's (B57.286).
// No tangerine: it is not a yes.

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

export function TripProtectionCard(props: { plan: Plan; agentName: string; onAsk: (words: string) => void }) {
  return (
    <OnSolid>
      <TripProtectionBody {...props} />
    </OnSolid>
  )
}

function TripProtectionBody({ plan, agentName, onAsk }: { plan: Plan; agentName: string; onAsk: (words: string) => void }) {
  const { c } = useTheme()
  const parts = planParts(plan)
  const [picked, setPicked] = useState<PlanPart['key'] | null>(null)
  return (
    <View testID="trip-protection" style={{ alignSelf: 'flex-start', width: 340, maxWidth: '100%', borderRadius: 22, padding: 16, gap: 10, backgroundColor: c.page, boxShadow: '0 1px 2px rgba(17,18,22,0.06), 0 10px 28px rgba(17,18,22,0.07)' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="shield" size={16} color={c.ink2} />
        <Text style={{ flex: 1, fontFamily: fonts.uiBold, fontSize: 12, letterSpacing: 0.6, color: c.ink2 }}>TRIP PROTECTION</Text>
        <Chip dot>Not connected yet</Chip>
      </View>
      <Text style={{ fontFamily: fonts.display, fontSize: 18, lineHeight: 22, letterSpacing: -0.18, color: c.ink }}>Flights and a stay together wait for a protected service.</Text>
      <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
        {`Talyvor books both in one plan only through a service that protects your money for the whole trip. Pick the part ${agentName} books now. You book the other parts yourself.`}
      </Text>
      <View accessibilityLabel="The parts of this plan" style={{ gap: 8 }}>
        {parts.map((p) => (
          // B57.286 — as screen 12 draws a part: the whole row is the press, its name and what is in it, its price on the
          // right; the one chosen wears the 2 px ink ring.
          <Press
            key={p.key}
            kind="row"
            testID={`plan-part-${p.key}`}
            accessibilityRole="button"
            accessibilityLabel={`Choose ${lowerFirst(p.label)}`}
            accessibilityState={{ selected: picked === p.key }}
            onPress={() => {
              setPicked(p.key)
              onAsk(`Book ${lowerFirst(p.label)} now.`)
            }}
            radius={16}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 9, backgroundColor: c.cloud, boxShadow: picked === p.key ? `inset 0 0 0 2px ${c.ink}` : undefined }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink }}>{p.label}</Text>
              <Text numberOfLines={2} style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2 }}>
                {p.items.map((i) => i.title).join(' · ')}
              </Text>
            </View>
            <Text testID="plan-part-price" style={{ fontFamily: fonts.uiBold, fontSize: 14.5, color: c.ink, fontVariant: ['tabular-nums'] }}>
              {p.total ? formatMinor(p.total.minor, p.total.currency) : 'Pay there'}
            </Text>
          </Press>
        ))}
      </View>
    </View>
  )
}
