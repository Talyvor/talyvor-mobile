import type { ChatGroupAgent, GiftDrop } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { Fragment } from 'react'
import { Text, TextInput, View } from 'react-native'

import { agentOfIdentity, type GroupView, memberWords } from '../group-chat'
import type { Line } from '../person-chat'
import { fonts, useTheme } from '../theme'
import { clock, currencySign, DayPill, dayWords } from './agent-thread'
import { GroupPicture, KindLabel } from './chat-list'
import { Face } from './face'
import { GiftCard } from './gift-drop'
import { PotLine } from './group-pot'
import { HOME_MONEY } from './home'
import { Icon, type IconName } from './icon'
import { MoneyLabel } from './money-label'
import { firstName, Time } from './person-thread'
import { Press } from './press'

// B68.43 — a group on the phone (CHAT-DESIGN.md section 8, screen 6, without the pot): the header with the group's
// initials, its name and who is in it, the first line that says who reads the chat, each person's bubble with their name
// over it, an agent's with its face, its name and the "AI agent" label, and every membership change as a centred line.

/** The agents in the group, by name. */
export const agentsIn = (g: Pick<GroupView, 'people'>): ChatGroupAgent[] => g.people.flatMap((p) => (p.agent ? [p.agent] : []))

const and = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** The first line of a group (texts-light.json, ph gchat): with an agent in it, who else reads it, as approved. */
export function groupFirstLine(agents: readonly string[]): string {
  if (!agents.length) return 'Messages between the people here are end-to-end encrypted. Talyvor can’t read them.'
  const are = agents.length === 1 ? 'is an AI agent' : 'are AI agents'
  return `Messages between the people here are end-to-end encrypted. ${and(agents)} ${are} in this chat, so Talyvor’s agent service and the company that runs its AI read it too.`
}

/** Who is in it, as the header's second line: "Dana, Luca, you and Juno". */
export function groupWho(g: Pick<GroupView, 'people' | 'names'>): string {
  const people = g.people.filter((p) => !p.agent && !p.you).map((p) => firstName((p.person && g.names[p.person]) || 'Someone'))
  const you = g.people.some((p) => p.you) ? ['you'] : []
  return and([...people, ...you, ...agentsIn(g).map((a) => a.name)])
}

/** A page's bar, as Codes draws it: back, its title in the middle, and the Sandbox label (New group, an invite link). */
export function TitleBar({ title }: { title: string }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56 }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 56, right: 56, alignItems: 'center' }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ fontFamily: fonts.display, fontSize: 19, letterSpacing: -0.4, color: c.ink }}>
          {title}
        </Text>
      </View>
      <Press kind="round" accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ width: 36, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="back" size={22} color={c.ink} />
      </Press>
      <View style={{ justifyContent: 'center' }}>
        <MoneyLabel capability={HOME_MONEY} />
      </View>
    </View>
  )
}

/** B68.83 — onCall: the group's one Call button, as a person's chat has it; none while a call is in progress there. */
export function GroupHeader({ name, who, agent, onPeople, onCall }: { name: string; who: string; agent?: { id: string; name: string } | null; onPeople?: () => void; onCall?: () => void }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 56 }}>
      <Press kind="round" accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ width: 36, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="back" size={22} color={c.ink} />
      </Press>
      <Press kind="row" accessibilityRole="button" accessibilityLabel={`${name}, ${who}. People in this group`} onPress={onPeople ?? (() => undefined)} disabled={!onPeople} style={{ flexShrink: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <GroupPicture name={name} agent={agent} testID="gchat-picture" />
          <View style={{ flexShrink: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontFamily: fonts.display, fontSize: 18, color: c.ink }}>
              {name}
            </Text>
            <Text testID="gchat-who" numberOfLines={2} style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
              {who}
            </Text>
          </View>
        </View>
      </Press>
      <View style={{ flex: 1 }} />
      {onCall ? (
        <Press kind="round" accessibilityRole="button" accessibilityLabel={`Call ${name}`} hitSlop={4} onPress={onCall} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
          <Icon name="call" size={20} color={c.ink} />
        </Press>
      ) : null}
      <MoneyLabel capability={HOME_MONEY} />
    </View>
  )
}

/** B68.83 — a call in the group that rings or is on, drawn from Lens's call record: a centred line "Call in progress"
 * with Join, as the membership lines draw theirs. */
export function CallInProgress({ onJoin }: { onJoin: () => void }) {
  const { c } = useTheme()
  return (
    <View testID="gchat-call-line" style={{ alignSelf: 'center', maxWidth: 320, marginVertical: 2, flexDirection: 'row', gap: 8, alignItems: 'center', borderRadius: 18, paddingVertical: 4, paddingLeft: 11, paddingRight: 4, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      <Icon name="call" size={14} color={c.ink} />
      <Text style={{ flexShrink: 1, fontFamily: fonts.uiMedium, fontSize: 12, lineHeight: 16, color: c.ink }}>Call in progress</Text>
      <Press accessibilityRole="button" accessibilityLabel="Join" onPress={onJoin} style={{ height: 28, paddingHorizontal: 14, borderRadius: 14, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontFamily: fonts.uiMedium, fontSize: 13, color: c.onPrimary }}>Join</Text>
      </Press>
    </View>
  )
}

function FirstLine({ agents }: { agents: readonly string[] }) {
  const { c } = useTheme()
  return (
    <View testID="gchat-first-line" style={{ alignSelf: 'center', maxWidth: 320, flexDirection: 'row', gap: 8, alignItems: 'flex-start', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      <View style={{ flexShrink: 0, paddingTop: 1 }}>
        <Icon name={agents.length ? 'eye' : 'lock'} size={16} color={c.ink2} />
      </View>
      <Text style={{ flexShrink: 1, fontFamily: fonts.ui, fontSize: 12.5, lineHeight: 17, color: c.ink2 }}>{groupFirstLine(agents)}</Text>
    </View>
  )
}

function MemberLine({ words }: { words: string }) {
  const { c } = useTheme()
  return (
    <View testID="gchat-member-line" style={{ alignSelf: 'center', maxWidth: 320, marginVertical: 2, flexDirection: 'row', gap: 6, alignItems: 'center', borderRadius: 14, paddingVertical: 5, paddingHorizontal: 11, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      <Icon name="users" size={14} color={c.ink} />
      <Text style={{ flexShrink: 1, fontFamily: fonts.uiMedium, fontSize: 12, lineHeight: 16, color: c.ink }}>{words}</Text>
    </View>
  )
}

/** One line someone said (chat.js logBody): mine in ink on the right with the two ticks; theirs in glass on the left
 * with their first name inside it (.bub .by); an agent's with its face beside the bubble and its name and its "AI agent"
 * label inside (.gag), which nothing turns off. */
function Bubble({ line, g }: { line: Line; g: GroupView }) {
  const { c } = useTheme()
  const mine = line.from === 'me'
  const s = line.said
  const known = line.by ? g.who[line.by] : undefined
  // Lens's list of the group's devices says who is an agent; a device it has not listed yet is read from its own
  // credential, so an agent's label is drawn even before the list catches up. A device listed as a person never is.
  const agent = known ? (known.agent ?? null) : line.by ? agentOfIdentity(line.by) : null
  const name = agent ? agent.name : firstName((line.by && g.names[line.by]) || (known?.person && g.names[known.person]) || 'Someone')
  const words = s.t === 'text' || s.t === 'paid' || s.t === 'plan' || s.t === 'gift' ? s.words : s.t === 'photo' ? 'Photo' : s.t === 'voice' ? 'Voice note' : s.t === 'file' ? s.name : 'This message needs a newer version of Talyvor.'
  const bubble = (
    <View
      testID="gchat-bubble-body"
      style={{
        flexShrink: 1,
        backgroundColor: mine ? c.ink : c.card,
        boxShadow: mine ? undefined : `inset 0 0 0 1px ${c.frostLine === 'transparent' ? c.hairline : c.frostLine}`,
        borderRadius: 20,
        [mine ? 'borderBottomRightRadius' : 'borderBottomLeftRadius']: 6,
        paddingHorizontal: 14,
        paddingTop: 10,
        paddingBottom: 8,
        gap: 2,
      }}>
      {mine ? null : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
          <Text testID="gchat-sender" style={{ fontFamily: fonts.uiBold, fontSize: 12.5, color: c.ink2 }}>
            {name}
          </Text>
          {agent ? <KindLabel kind="agent" /> : null}
        </View>
      )}
      <Text style={{ fontFamily: fonts.ui, fontSize: 15, lineHeight: 21, color: mine ? c.page : c.ink }}>{words}</Text>
      <Time at={line.at} mine={mine} />
    </View>
  )
  if (agent)
    return (
      <View testID="gchat-bubble-agent" style={{ alignSelf: 'flex-start', maxWidth: '92%', flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <Face agent={{ id: agent.id, name: agent.name }} size={30} />
        {bubble}
      </View>
    )
  return (
    <View testID={mine ? 'gchat-bubble-mine' : 'gchat-bubble-person'} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '84%' }}>
      {bubble}
    </View>
  )
}

/** B68.44 — one move of the group's pot, from Lens's record of it, drawn in the thread as a centred line at its time. */
export type PotMove = { key: string; at: string; words: string }

/** The group as drawn: the first line, then what was said, each change and each move of the pot, oldest first, a day
 * pill before each day. B68.46 — gifts: Lens's record of each gift drop the thread can draw as a card, by line; a gift
 * line without one is drawn as its words. */
export function GroupThread({
  g,
  moves = [],
  gifts = {},
  onClaim = async () => undefined,
}: {
  g: GroupView
  moves?: readonly PotMove[]
  gifts?: Readonly<Record<string, GiftDrop>>
  onClaim?: (id: string) => Promise<string | void>
}) {
  const agents = agentsIn(g).map((a) => a.name)
  const all: ({ line: Line } | { move: PotMove })[] = [...g.lines.map((line) => ({ line })), ...moves.map((move) => ({ move }))]
  const at = (x: (typeof all)[number]) => Date.parse('line' in x ? x.line.at : x.move.at)
  if (moves.length) all.sort((a, b) => at(a) - at(b))
  return (
    <View accessibilityLabel={`Your group ${g.name ?? ''}`} style={{ gap: 7 }}>
      <FirstLine agents={agents} />
      {all.map((x, i) => {
        const when = 'line' in x ? x.line.at : x.move.at
        const words = dayWords(when)
        const before = all[i - 1]
        const pill = !before || dayWords('line' in before ? before.line.at : before.move.at) !== words ? <DayPill words={words} /> : null
        if ('move' in x)
          return (
            <Fragment key={`pot:${x.move.key}`}>
              {pill}
              <PotLine words={`${x.move.words} · ${clock(x.move.at)}`} />
            </Fragment>
          )
        const l = x.line
        return (
          <Fragment key={l.key}>
            {pill}
            {l.said.t === 'member' ? (
              <MemberLine words={`${memberWords(l.said.event, g.names, g.you?.person ?? g.me)} · ${clock(l.at)}`} />
            ) : l.said.t === 'gift' && gifts[l.key] ? (
              <GiftCard drop={gifts[l.key]!} onClaim={onClaim} />
            ) : (
              <Bubble line={l} g={g} />
            )}
          </Fragment>
        )
      })}
    </View>
  )
}

/** The composer: the message box and Send. B68.44 — with a pot, the money button first, in the pot's currency sign,
 * opening "The pot". B68.46 — without one, it opens Gift drop. */
export function GroupComposer({
  name,
  text,
  onText,
  sending,
  onSend,
  currency,
  onMoney,
  moneyLabel = 'The pot: add, pay or split',
  moneyIcon,
}: {
  name: string
  text: string
  onText: (t: string) => void
  sending: boolean
  onSend: () => void
  currency?: string
  onMoney?: () => void
  /** B68.46 — what the money button opens: "The pot" with a pot, "Gift drop" without one */
  moneyLabel?: string
  /** B57.284 — the mark the money button wears instead of the currency sign: the gift's, without a pot */
  moneyIcon?: IconName
}) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {onMoney ? (
        <Press kind="round" accessibilityRole="button" accessibilityLabel={moneyLabel} onPress={onMoney} radius={26}>
          <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.page, borderWidth: 1.5, borderColor: c.control }}>
            {moneyIcon ? <Icon name={moneyIcon} size={22} color={c.ink} /> : <Text style={{ fontFamily: fonts.display, fontSize: 22, color: c.ink }}>{currencySign(currency ?? null)}</Text>}
          </View>
        </Press>
      ) : null}
      <MessageBox name={name} text={text} onText={onText} sending={sending} onSend={onSend} />
    </View>
  )
}

function MessageBox({ name, text, onText, sending, onSend }: { name: string; text: string; onText: (t: string) => void; sending: boolean; onSend: () => void }) {
  const { c } = useTheme()
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 26, borderWidth: 1.5, borderColor: c.control, backgroundColor: c.page, paddingLeft: 16, paddingRight: 3 }}>
      <TextInput
        accessibilityLabel={`Message ${name}`}
        placeholder="Message"
        placeholderTextColor={c.ink3}
        maxLength={4000}
        value={text}
        onChangeText={onText}
        onSubmitEditing={onSend}
        returnKeyType="send"
        style={{ flex: 1, height: '100%', fontFamily: fonts.ui, fontSize: 16, color: c.ink }}
      />
      <Press
        kind="round"
        accessibilityRole="button"
        accessibilityLabel="Send"
        accessibilityState={{ disabled: sending || !text.trim() }}
        disabled={sending || !text.trim()}
        onPress={onSend}
        style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.ink, opacity: sending || !text.trim() ? 0.5 : 1 }}>
        <Icon name="arrowUp" size={16} color={c.page} />
      </Press>
    </View>
  )
}
