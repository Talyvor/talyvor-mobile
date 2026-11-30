import { Text, View } from 'react-native'

import { fonts, useTheme } from '../theme'
import { Icon } from './icon'

// B30.151 — the phone's half of suite B30.150. An account Lens holds for review (B30.149) can sign in and read, and moves
// no money until an operator releases it. It is told one calm sentence, Lens's notice, drawn where Home draws Every agent
// is paused but in a calm cloud tone with a clock, not danger; and every money action is greyed out with that sentence as
// its reason. Nothing here names a list, a match or why. The Pocket reference has no held-account state.
// B57.251 — so the line is drawn as the reference draws a note that tells rather than asks (.note2: cloud, 14 round, 12 by
// 14, 13.5 in ink-2, its small mark at the first line), and a greyed button as its .btn[disabled] (.45, no shadow).

/** The held account's one line, on the screens that move money; nothing while the account is not held. */
export function AccountHeldNotice({ held }: { held: string | undefined }) {
  const { c } = useTheme()
  if (held === undefined) return null
  return (
    <View
      testID="account-held"
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
      style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 14, backgroundColor: c.cloud }}>
      <View style={{ marginTop: 1.5 }}>
        <Icon name="clock" size={16} color={c.ink2} />
      </View>
      <Text style={{ flex: 1, fontFamily: fonts.ui, fontSize: 13.5, lineHeight: 19, color: c.ink2 }}>{held}</Text>
    </View>
  )
}

/** The sentence once more, small, under a money button it greys out (as the web's HeldActions draws it). */
export function HeldReason({ held }: { held: string | undefined }) {
  const { c } = useTheme()
  if (held === undefined) return null
  return <Text style={{ fontFamily: fonts.ui, fontSize: 13, lineHeight: 18, color: c.ink3 }}>{held}</Text>
}
