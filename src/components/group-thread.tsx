import type { ChatGroupAgent } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { Fragment } from 'react'
import { Text, TextInput, View } from 'react-native'

import { agentOfIdentity, type GroupView, memberWords } from '../group-chat'
import type { Line } from '../person-chat'
import { fonts, useTheme } from '../theme'
import { clock, DayPill, dayWords } from './agent-thread'
import { KindLabel } from './chat-list'
import { Face } from './face'
import { HOME_MONEY } from './home'
import { Icon } from './icon'
import { MoneyLabel } from './money-label'
import { firstName, initials } from './person-thread'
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

export function GroupHeader({ name, who, onPeople }: { name: string; who: string; onPeople?: () => void }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 56 }}>
      <Press kind="round" accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ width: 36, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="back" size={22} color={c.ink} />
      </Press>
      <Press kind="row" accessibilityRole="button" accessibilityLabel={`${name}, ${who}. People in this group`} onPress={onPeople ?? (() => undefined)} disabled={!onPeople}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
            <Text style={{ fontFamily: fonts.display, fontSize: 15, color: c.ink2 }}>{initials(name)}</Text>
          </View>
          <View style={{ flexShrink: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontFamily: fonts.display, fontSize: 18, color: c.ink }}>
              {name}
            </Text>
            <Text testID="gchat-who" numberOfLines={1} style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
              {who}
            </Text>
          </View>
        </View>
      </Press>
      <View style={{ flex: 1 }} />
      <MoneyLabel capability={HOME_MONEY} />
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

/** One line someone said: mine in ink on the right; theirs in glass on the left under their name, and an agent's under
 * its face, its name and its "AI agent" label, which nothing turns off. */
function Bubble({ line, g }: { line: Line; g: GroupView }) {
  const { c } = useTheme()
  const mine = line.from === 'me'
  const s = line.said
  const known = line.by ? g.who[line.by] : undefined
  // Lens's list of the group's devices says who is an agent; a device it has not listed yet is read from its own
  // credential, so an agent's label is drawn even before the list catches up. A device listed as a person never is.
  const agent = known ? (known.agent ?? null) : line.by ? agentOfIdentity(line.by) : null
  const name = agent ? agent.name : (line.by && g.names[line.by]) || (known?.person && g.names[known.person]) || 'Someone'
  const words = s.t === 'text' || s.t === 'paid' || s.t === 'plan' ? s.words : s.t === 'photo' ? 'Photo' : s.t === 'voice' ? 'Voice note' : s.t === 'file' ? s.name : 'This message needs a newer version of Talyvor.'
  return (
    <View testID={mine ? 'gchat-bubble-mine' : agent ? 'gchat-bubble-agent' : 'gchat-bubble-person'} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '84%', gap: 4 }}>
      {mine ? null : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 4 }}>
          {agent ? <Face agent={{ id: agent.id, name: agent.name }} size={22} /> : null}
          <Text testID="gchat-sender" style={{ fontFamily: fonts.uiBold, fontSize: 12.5, color: c.ink2 }}>
            {name}
          </Text>
          {agent ? <KindLabel kind="agent" /> : null}
        </View>
      )}
      <View
        style={{
          backgroundColor: mine ? c.ink : c.card,
          boxShadow: mine ? undefined : `inset 0 0 0 1px ${c.frostLine === 'transparent' ? c.hairline : c.frostLine}`,
          borderRadius: 20,
          [mine ? 'borderBottomRightRadius' : 'borderBottomLeftRadius']: 6,
          paddingHorizontal: 14,
          paddingTop: 10,
          paddingBottom: 8,
          gap: 2,
        }}>
        <Text style={{ fontFamily: fonts.ui, fontSize: 15, lineHeight: 21, color: mine ? c.page : c.ink }}>{words}</Text>
        <Text style={{ alignSelf: 'flex-end', fontFamily: fonts.uiMedium, fontSize: 11, color: mine ? c.page : c.ink3, opacity: mine ? 0.74 : 1, fontVariant: ['tabular-nums'] }}>{clock(line.at)}</Text>
      </View>
    </View>
  )
}

/** The group as drawn: the first line, then what was said and each change, oldest first, a day pill before each day. */
export function GroupThread({ g }: { g: GroupView }) {
  const agents = agentsIn(g).map((a) => a.name)
  return (
    <View accessibilityLabel={`Your group ${g.name ?? ''}`} style={{ gap: 7 }}>
      <FirstLine agents={agents} />
      {g.lines.map((l, i) => {
        const words = dayWords(l.at)
        const pill = i === 0 || dayWords(g.lines[i - 1]!.at) !== words ? <DayPill words={words} /> : null
        return (
          <Fragment key={l.key}>
            {pill}
            {l.said.t === 'member' ? <MemberLine words={`${memberWords(l.said.event, g.names, g.you?.person ?? undefined)} · ${clock(l.at)}`} /> : <Bubble line={l} g={g} />}
          </Fragment>
        )
      })}
    </View>
  )
}

/** The composer: the message box and Send. */
export function GroupComposer({ name, text, onText, sending, onSend }: { name: string; text: string; onText: (t: string) => void; sending: boolean; onSend: () => void }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 26, borderWidth: 1.5, borderColor: c.control, backgroundColor: c.page, paddingLeft: 16, paddingRight: 3 }}>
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
