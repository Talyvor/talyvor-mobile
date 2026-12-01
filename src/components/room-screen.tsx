import { type ChatMoney, type EarningsPayout, formatMinor, type RoomDetail, type RoomMember, type RoomTask } from '@talyvor/bff-client'
import { Text, View } from 'react-native'

import { fonts, useTheme } from '../theme'
import { type Fact, Facts, SectionHead } from './agent-card-screen'
import { amountText } from './agent-thread'
import { initials, KindLabel } from './chat-list'
import { HOME_MONEY } from './home'
import { MoneyLabel } from './money-label'
import { Back, Body, Card, Note, Row } from './ui'

// B68.19 — a Room on the phone, opened from its row in Chats (CHAT-DESIGN.md section 6, Phase 1: "Rooms back on without
// room messages"). The phone had no Room screen, so this one reads today's Room reads and changes nothing: its tasks, the
// money its wallet holds, its payouts and its members. Room messages stay off until encrypted groups (Lens B68.12), so
// there is no message list and no message box, only Lens's own sentence saying so.

/** Lens's sentence for a Room message while they are off (B68.12's ROOM_MESSAGES_LATER). */
export const ROOM_MESSAGES_LATER = 'Messages in Rooms come with encrypted groups.'

const ROLE_WORDS: Record<string, string> = { owner: 'Owner', editor: 'Editor', member: 'Member', viewer: 'Viewer' }

/** A member as this workspace reads them: "You", or their workspace's name. */
function who(ws: string, me: string, members: readonly RoomMember[], fallback = 'A member'): string {
  if (ws === me) return 'You'
  return members.find((m) => m.workspace_id === ws)?.workspace_name || fallback
}

/** One task's state: who took it, or that anyone in the Room may. */
export function taskState(t: RoomTask, me: string): string {
  if (!t.claimant_workspace_id) return 'Open · anyone in the room may claim it'
  return `Claimed by ${t.claimant_workspace_id === me ? 'you' : t.claimant_workspace_name || 'a member'}`
}

/** One member's part of a payout, in the words the web's Room reads after it (suite RoomSettings payoutLine). */
export function payoutLine(p: EarningsPayout, me: string, members: readonly RoomMember[]): string {
  const name = who(p.recipient_workspace_id, me, members)
  const you = p.recipient_workspace_id === me
  const amount = formatMinor(p.amount_minor, p.currency)
  switch (p.status) {
    case 'completed':
      return `${name}: ${amount}, paid`
    case 'pending':
      return `${name}: ${amount}, on its way`
    case 'held':
      return `${name}: ${amount}, held until ${you ? 'you save' : `${name} saves`} payout details`
    default:
      return `${name}: ${amount}, not paid: ${p.detail || p.status}`
  }
}

/** The Room's own payouts among the workspace's: a Room's carry the source "room:{roomID}:{key}". */
export const roomPayouts = (payouts: readonly EarningsPayout[], roomID: string) => payouts.filter((p) => p.source.startsWith(`room:${roomID}:`))

export function RoomView({ room, tasks, payouts, held, peg }: { room: RoomDetail; tasks: readonly RoomTask[]; payouts: readonly EarningsPayout[]; held: ChatMoney | null; peg: number | null }) {
  const { c } = useTheme()
  const me = room.me?.workspace_id ?? ''
  const members = room.members ?? []
  const taken = tasks.filter((t) => !!t.claimant_workspace_id).length
  const count = room.member_count || members.length
  const facts: Fact[] = []
  if (held) facts.push({ label: 'Money held', value: amountText(held, peg), words: amountText(held, peg) })
  const taskWords = tasks.length ? `${taken} of ${tasks.length} taken` : 'None yet'
  facts.push({ label: 'Tasks', value: taskWords, words: taskWords })

  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
        <Back home="/" />
        <MoneyLabel capability={HOME_MONEY} />
      </View>
      <View testID="room-hero" style={{ alignItems: 'center', gap: 6, paddingTop: 6, paddingBottom: 4 }}>
        <View style={{ width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
          <Text style={{ fontFamily: fonts.uiBold, fontSize: 28, color: c.ink2 }}>{initials(room.title)}</Text>
        </View>
        <Text accessibilityRole="header" style={{ marginTop: 6, textAlign: 'center', fontFamily: fonts.display, fontSize: 26, color: c.ink }}>
          {room.title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <KindLabel kind="room" />
          <Text style={{ fontFamily: fonts.ui, fontSize: 16, color: c.ink }}>{`${count} ${count === 1 ? 'member' : 'members'}`}</Text>
        </View>
        {room.description ? <Body muted style={{ textAlign: 'center' }}>{room.description}</Body> : null}
      </View>
      <Facts testID="room-facts" rows={facts} />

      <SectionHead title="Tasks" />
      {tasks.length ? (
        <Card testID="room-tasks">
          {tasks.map((t, i) => (
            <Row key={t.id} first={i === 0} title={t.title} sub={`Size ${t.size} · ${t.points.toLocaleString('en-GB')} points`} under={<Text style={{ flexBasis: '100%', fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>{taskState(t, me)}</Text>} />
          ))}
        </Card>
      ) : (
        <Body muted>No tasks on the board yet.</Body>
      )}

      <SectionHead title="Payouts" />
      {payouts.length ? (
        <Card testID="room-payouts">
          {payouts.map((p, i) => (
            <View key={p.id} style={{ paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
              <Text style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink, fontVariant: ['tabular-nums'] }}>{payoutLine(p, me, members)}</Text>
            </View>
          ))}
        </Card>
      ) : (
        <Body muted>No payouts from this room yet.</Body>
      )}

      <SectionHead title="Members" />
      <Card testID="room-members">
        {members.map((m, i) => (
          <Row key={m.workspace_id} first={i === 0} title={who(m.workspace_id, me, members, m.workspace_name)} sub={ROLE_WORDS[m.role] ?? m.role} />
        ))}
      </Card>

      <Note icon="lock">{ROOM_MESSAGES_LATER}</Note>
    </>
  )
}
