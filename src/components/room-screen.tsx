import { type ChatMoney, type EarningsPayout, formatMinor, type RoomDetail, type RoomMember, type RoomTask } from '@talyvor/bff-client'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

import { fonts, useTheme } from '../theme'
import { type Fact, Facts, SectionHead } from './agent-card-screen'
import { amountText } from './agent-thread'
import { initials } from './chat-list'
import { HOME_MONEY } from './home'
import { Icon } from './icon'
import { MoneyLabel } from './money-label'
import { Back, Body, Card, Note, Row } from './ui'

// B68.19 — a Room on the phone, opened from its row in Chats (CHAT-DESIGN.md section 6, Phase 1: "Rooms back on without
// room messages"). The phone had no Room screen, so this one reads today's Room reads and changes nothing: its tasks, the
// money its wallet holds, its payouts and its members. Room messages stay off until encrypted groups (Lens B68.12), so
// there is no message list and no message box, only Lens's own sentence saying so.
// B57.255 — drawn in Pocket as the agent card (Talyvor Chat screen 3) draws its facts and sections: a 96 picture and the
// card's 26-high label, tasks and members as rows that lead with their mark, and payouts as facts.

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

/** Where a payout is, in the words the web's Room reads after its sum (suite RoomSettings payoutLine). */
function payoutState(p: EarningsPayout, name: string, you: boolean): string {
  switch (p.status) {
    case 'completed':
      return 'paid'
    case 'pending':
      return 'on its way'
    case 'held':
      return `held until ${you ? 'you save' : `${name} saves`} payout details`
    default:
      return `not paid: ${p.detail || p.status}`
  }
}

/** One member's part of a payout, in the words the web's Room reads after it (suite RoomSettings payoutLine). */
export function payoutLine(p: EarningsPayout, me: string, members: readonly RoomMember[]): string {
  const name = who(p.recipient_workspace_id, me, members)
  return `${name}: ${formatMinor(p.amount_minor, p.currency)}, ${payoutState(p, name, p.recipient_workspace_id === me)}`
}

/** A payout as one of the card's facts: the member on the left; its sum over where it is on the right. */
function payoutFact(p: EarningsPayout, me: string, members: readonly RoomMember[], ink: string, muted: string): Fact {
  const name = who(p.recipient_workspace_id, me, members)
  const amount = formatMinor(p.amount_minor, p.currency)
  const state = payoutState(p, name, p.recipient_workspace_id === me)
  return {
    id: p.id,
    label: name,
    words: `${amount}, ${state}`,
    value: (
      <View style={{ flexShrink: 1, alignItems: 'flex-end', gap: 2 }}>
        <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: ink, fontVariant: ['tabular-nums'] }}>{amount}</Text>
        <Text style={{ textAlign: 'right', fontFamily: fonts.ui, fontSize: 13, color: muted }}>{state[0].toUpperCase() + state.slice(1)}</Text>
      </View>
    ),
  }
}

/** The 36 circle a row leads with, as the agent card's rules lead with theirs. */
function Mark({ children, testID }: { children: ReactNode; testID?: string }) {
  const { c } = useTheme()
  return (
    <View testID={testID} style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
      {children}
    </View>
  )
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
        <View style={{ width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
          <Text style={{ fontFamily: fonts.uiBold, fontSize: 32, color: c.ink2 }}>{initials(room.title)}</Text>
        </View>
        <Text accessibilityRole="header" style={{ marginTop: 6, textAlign: 'center', fontFamily: fonts.display, fontSize: 26, color: c.ink }}>
          {room.title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View testID="room-label" style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: c.cloud, boxShadow: `inset 0 0 0 1px ${c.frostLine}` }}>
            <Icon name="rooms" size={15} color={c.ink} />
            <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: c.ink }}>Room</Text>
          </View>
          <Text style={{ fontFamily: fonts.ui, fontSize: 16, color: c.ink }}>{`${count} ${count === 1 ? 'member' : 'members'}`}</Text>
        </View>
        {room.description ? <Body muted style={{ textAlign: 'center' }}>{room.description}</Body> : null}
      </View>
      <Facts testID="room-facts" rows={facts} />

      <SectionHead title="Tasks" />
      {tasks.length ? (
        <Card testID="room-tasks">
          {tasks.map((t, i) => (
            <Row
              key={t.id}
              first={i === 0}
              left={
                <Mark testID={t.claimant_workspace_id ? 'room-task-taken' : 'room-task-open'}>
                  <Icon name={t.claimant_workspace_id ? 'approvals' : 'clock'} size={18} color={c.ink} />
                </Mark>
              }
              title={t.title} sub={`Size ${t.size} · ${t.points.toLocaleString('en-GB')} points`} under={<Text style={{ flexBasis: '100%', fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>{taskState(t, me)}</Text>} />
          ))}
        </Card>
      ) : (
        <Body muted>No tasks on the board yet.</Body>
      )}

      <SectionHead title="Payouts" />
      {payouts.length ? (
        <Facts testID="room-payouts" rows={payouts.map((p) => payoutFact(p, me, members, c.ink, c.ink3))} />
      ) : (
        <Body muted>No payouts from this room yet.</Body>
      )}

      <SectionHead title="Members" />
      <Card testID="room-members">
        {members.map((m, i) => (
          <Row
            key={m.workspace_id}
            first={i === 0}
            left={
              <Mark>
                <Text style={{ fontFamily: fonts.uiBold, fontSize: 13, color: c.ink2 }}>{initials(m.workspace_name || who(m.workspace_id, me, members))}</Text>
              </Mark>
            }
            title={who(m.workspace_id, me, members, m.workspace_name)}
            sub={ROLE_WORDS[m.role] ?? m.role}
          />
        ))}
      </Card>

      <Note icon="lock">{ROOM_MESSAGES_LATER}</Note>
    </>
  )
}
