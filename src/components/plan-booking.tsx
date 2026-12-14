import { formatMinor, type Plan } from '@talyvor/bff-client'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { type PlanPart, planParts } from '../plan-booking'
import { KIND_ICON } from '../plan-services'
import { fonts, useTheme } from '../theme'
import { Icon } from './icon'
import { Press } from './press'
import { OnSolid } from './thread-services'
import { Chip } from './ui'

// plan-booking.tsx — B69.34: the solid card for a plan with no protected service (talyvor-chat CHAT-DESIGN.md section 9's
// "With no protected service", with section 10's three parts), as the web's B69.32 draws it: "Trip protection", "Not
// connected yet", its line and two sentences, then each part with its price. Choosing a part puts the ask in the message
// box for the owner to send: a part inside the agent's rules is booked with its receipt, a part above them brings its
// request. Once a part is booked it says so and the others are the owner's to book. No tangerine: it is not a yes.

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
  const anyBooked = parts.some((p) => p.items.some((i) => i.state === 'booked'))
  return (
    <View testID="trip-protection" style={{ alignSelf: 'flex-start', width: 340, maxWidth: '100%', borderRadius: 22, padding: 16, gap: 12, backgroundColor: c.page, boxShadow: '0 1px 2px rgba(17,18,22,0.06), 0 10px 28px rgba(17,18,22,0.07)' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="shield" size={16} color={c.ink2} />
        <Text style={{ flex: 1, fontFamily: fonts.uiBold, fontSize: 12, letterSpacing: 0.6, color: c.ink2 }}>TRIP PROTECTION</Text>
        <Chip>Not connected yet</Chip>
      </View>
      <Text style={{ fontFamily: fonts.display, fontSize: 18, color: c.ink }}>Flights and a stay together wait for a protected service.</Text>
      <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
        {`Talyvor books both in one plan only through a service that protects your money for the whole trip. Pick the part ${agentName} books now. You book the other parts yourself.`}
      </Text>
      <View accessibilityLabel="The parts of this plan" style={{ gap: 8 }}>
        {parts.map((p) => {
          const words = p.booked ? 'Booked' : anyBooked ? 'Yours to book' : null
          return (
            <View
              key={p.key}
              testID={`plan-part-${p.key}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: c.cloud, boxShadow: picked === p.key ? `inset 0 0 0 2px ${c.ink}` : undefined }}>
              <View style={{ width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: c.page }}>
                <Icon name={KIND_ICON[p.items[0]?.kind ?? ''] ?? 'doc'} size={18} color={c.ink} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink }}>{p.label}</Text>
                <Text numberOfLines={2} style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2 }}>
                  {p.items.map((i) => i.title).join(' · ')}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text testID="plan-part-price" style={{ fontFamily: fonts.uiBold, fontSize: 14.5, color: c.ink, fontVariant: ['tabular-nums'] }}>
                  {p.total ? formatMinor(p.total.minor, p.total.currency) : 'Pay there'}
                </Text>
                {words ? (
                  <Text style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2 }}>{words}</Text>
                ) : (
                  <Press
                    kind="round"
                    accessibilityRole="button"
                    accessibilityLabel={`Choose ${lowerFirst(p.label)}`}
                    accessibilityState={{ selected: picked === p.key }}
                    onPress={() => {
                      setPicked(p.key)
                      onAsk(`Book ${lowerFirst(p.label)} now.`)
                    }}
                    radius={16}
                    style={{ height: 32, borderRadius: 16, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: c.page }}>
                    <Text style={{ fontFamily: fonts.uiBold, fontSize: 13, color: c.ink }}>Choose</Text>
                  </Press>
                )}
              </View>
            </View>
          )
        })}
      </View>
    </View>
  )
}
