import { router } from 'expo-router'
import { Text, View } from 'react-native'

import { firstLine } from '@/components/agent-thread'
import { HOME_MONEY } from '@/components/home'
import { Icon, type IconName } from '@/components/icon'
import { MoneyLabel } from '@/components/money-label'
import { Press } from '@/components/press'
import { Body, Card, Row, Screen } from '@/components/ui'
import { fonts, useTheme } from '@/theme'

// B68.34 — Who can read what (CHAT-DESIGN.md section 8, screen 11, `privacy`), opened from the chat card in You. Words
// as texts-light.json's "ph privacy", the same as the web's panel (suite B68.33, WhoCanRead.tsx): what Talyvor can't
// read, what it can, and the first line of an agent's chat as the chat shows it.
// B57.265 — in Pocket: each row's mark is privacyBody's (a handset for a call, a note for a payment, Help's bubble for a report).

type ReadRow = readonly [IconName, string, string]

export const CANT_READ: readonly ReadRow[] = [
  ['chats', 'A chat between people', 'Only you and the people in it'],
  ['call', 'A voice or video call', 'Only you and the people on it'],
  ['image', 'Photos, files and voice notes', 'Only you and who you send them to'],
  ['key', 'Your backup', 'Only you. Its key comes from your passkey'],
]

export const CAN_READ: readonly ReadRow[] = [
  ['agents', 'A chat with an agent in it', 'The people in it, Talyvor’s agent service, and the company that runs the agent’s AI'],
  ['money', 'A payment', 'You, who you pay, and Talyvor. Payments are never hidden'],
  ['help', 'A report you send', 'Only the messages you choose to send'],
]

function SectionHead({ icon, children }: { icon?: IconName; children: string }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
      {icon ? <Icon name={icon} size={16} color={c.ink2} /> : null}
      <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 18, lineHeight: 21.5, color: c.ink }}>
        {children}
      </Text>
    </View>
  )
}

function ReadList({ rows, testID }: { rows: readonly ReadRow[]; testID: string }) {
  const { c } = useTheme()
  const tile = { width: 36, height: 36, borderRadius: 18, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: c.cloud2 }
  return (
    <Card testID={testID}>
      {rows.map(([icon, title, line], i) => (
        <Row
          key={title}
          first={i === 0}
          left={
            <View style={tile}>
              <Icon name={icon} size={18} color={c.ink} />
            </View>
          }
          title={title}
          sub={line}
        />
      ))}
    </Card>
  )
}

export default function WhoCanReadScreen() {
  const { c } = useTheme()
  return (
    <Screen>
      {/* The bar: back, the title in its middle, and Sandbox (the reference's navBack, as Codes draws it). */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56 }}>
        <View pointerEvents="none" style={{ position: 'absolute', left: 44, right: 96, alignItems: 'center' }}>
          <Text accessibilityRole="header" numberOfLines={1} style={{ fontFamily: fonts.display, fontSize: 19, letterSpacing: -0.4, color: c.ink }}>
            Who can read what
          </Text>
        </View>
        <Press kind="round" accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings'))} style={{ width: 36, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="back" size={22} color={c.ink} />
        </Press>
        <View style={{ justifyContent: 'center' }}>
          <MoneyLabel capability={HOME_MONEY} />
        </View>
      </View>
      <Card>
        <Text style={{ fontFamily: fonts.display, fontSize: 20, lineHeight: 25, color: c.ink }}>Talyvor can’t read your chats with people.</Text>
        <Body muted>They are encrypted on your phone, always. Money is different: it is never hidden.</Body>
      </Card>
      <SectionHead icon="lock">Talyvor can’t read</SectionHead>
      <ReadList rows={CANT_READ} testID="privacy-cant-read" />
      <SectionHead icon="eye">Talyvor can read</SectionHead>
      <ReadList rows={CAN_READ} testID="privacy-can-read" />
      <SectionHead>The first time you chat with an agent</SectionHead>
      <View testID="privacy-first-line" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: c.cloud }}>
        <Icon name="eye" size={15} color={c.ink3} />
        <Text style={{ flex: 1, fontFamily: fonts.ui, fontSize: 13.5, lineHeight: 19, color: c.ink2 }}>{firstLine('Juno')}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Icon name="shield" size={18} color={c.ink2} />
        <Body muted style={{ flex: 1 }}>
          Everyone on Talyvor is an identity-checked adult. You block or report anyone in two taps.
        </Body>
      </View>
    </Screen>
  )
}
