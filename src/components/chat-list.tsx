import { type ChatPerson, type ChatRow, type CurrencyAccount } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Image, Pressable, Text, TextInput, View } from 'react-native'

import { type Shows } from '@/account'
import { chatWhen } from '@/activity'
import { balancesByCurrency } from '@/balances'
import { type ListRow } from '@/person-rows'
import { Face } from './face'
import { HOME_MONEY } from './home'
import { Icon, type IconName } from './icon'
import { Money } from './money'
import { MoneyLabel } from './money-label'
import { BottomSheet } from './pay-sheet'
import { Press } from './press'
import { Body, Card } from './ui'
import { fonts, useTheme } from '@/theme'

// B68.15 — the chat list, screen 1 of Talyvor Chat on the phone (CHAT-DESIGN.md section 2, its Phase 1 form): the money
// strip, the filters All, Agents and Rooms, and one frosted card of rows 72 high, from Lens's /api/chats (B68.5). Lens
// words each row's second line and orders the rows (requests waiting first, then the newest, Talyvor Help last); the
// phone draws them. Tangerine is only for your yes; unread is counted in ink.
// B68.34 — people's chats in the list too (person-rows.ts: made on the phone from the chat it decrypted), the People
// filter, and New's New chat and Scan a code.

export type ChatFilter = 'all' | 'people' | 'agents' | 'groups' | 'rooms'
export const CHAT_FILTERS: { id: ChatFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'people', label: 'People' },
  { id: 'agents', label: 'Agents' },
  { id: 'groups', label: 'Groups' },
  { id: 'rooms', label: 'Rooms' },
]

/** The rows a filter and a search show, in Lens's order: a filter keeps its kind, a search keeps the names it is in. */
export function shownChats(rows: readonly ListRow[], filter: ChatFilter, search: string): ListRow[] {
  const q = search.trim().toLowerCase()
  const kind = { people: 'person', agents: 'agent', groups: 'group', rooms: 'room' } as const
  return rows
    .filter((r) => filter === 'all' || r.kind === kind[filter])
    .filter((r) => !q || r.name.toLowerCase().includes(q))
}

/** What the list says when no row is shown (section 2's empty states). */
export function emptyWords(filter: ChatFilter, search: string): string {
  if (search.trim()) return 'No chat with that name.'
  if (filter === 'people') return 'No chats with people yet. Press the plus to start one.'
  if (filter === 'groups') return 'No groups yet. Press the plus to make one.'
  return filter === 'agents' ? 'No agents yet. Press the plus to make one.' : 'Nothing here yet.'
}

/** A round 44 button of the header and the money strip: glass, or ink for Pay. */
export function RoundButton({ icon, label, onPress, ink }: { icon: IconName; label: string; onPress: () => void; ink?: boolean }) {
  const { c } = useTheme()
  return (
    <Press kind="round" accessibilityRole="button" accessibilityLabel={label} onPress={onPress} ripple={ink ? undefined : 'ink'} radius={22}>
      <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: ink ? c.ink : c.card, boxShadow: ink ? undefined : `inset 0 0 0 1px ${c.hairline}` }}>
        <Icon name={icon} size={20} color={ink ? c.page : c.ink} />
      </View>
    </Press>
  )
}

/** The money strip: your total, which opens Money, Scan a code (B68.32, Codes on its Scan tab), and Pay. */
export function MoneyStrip({ shows, accounts }: { shows: Shows; accounts: readonly CurrencyAccount[] }) {
  const { c } = useTheme()
  const held = balancesByCurrency(accounts, shows)
  const label = shows.team ? 'Your company’s total' : 'Your total'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, borderRadius: 22, paddingVertical: 8, paddingLeft: 16, paddingRight: 10, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      <Pressable accessibilityRole="link" accessibilityLabel={`${label}, open Money`} onPress={() => router.navigate('/money')} style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: fonts.uiMedium, fontSize: 11, letterSpacing: 0.44, textTransform: 'uppercase', color: c.ink2 }}>{label}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8 }}>
          {held.length === 0 ? <Money minor={0} currency="USD" size={25} /> : held.map((h) => <Money key={h.currency} minor={h.minor} currency={h.currency} size={held.length > 1 ? 18 : 25} countUp />)}
        </View>
      </Pressable>
      <RoundButton icon="scan" label="Scan a code" onPress={() => router.push('/code?tab=scan')} />
      <RoundButton ink icon="send" label="Pay" onPress={() => router.push('/pay')} />
    </View>
  )
}

/** The second line's icon for what the row is about; a message the agent wrote, and Help's line, have none. A person's
 * row brings its own (person-rows.ts). */
function lineIcon(r: ListRow): IconName | null {
  if (r.kind === 'person' || r.kind === 'group') return r.icon
  switch (r.line) {
    case 'request':
      return 'approvals'
    case 'receipt':
      return 'doc'
    case 'paused':
      return 'pause'
    case 'new':
      return 'plus'
    case 'room':
      return 'rooms'
    case 'decision':
      return 'check'
    case 'plan':
      return 'doc'
    case 'booked':
      return 'ticket'
    case 'message':
      return r.author === 'owner' ? 'check' : null
  }
  return null
}

/** The label beside the name: "AI agent" on every agent (nobody can turn it off), "AI" on Talyvor Help, "Room" on a Room. */
export function KindLabel({ kind }: { kind: ChatRow['kind'] }) {
  const { c } = useTheme()
  const words = kind === 'agent' ? 'AI agent' : kind === 'help' ? 'AI' : 'Room'
  return (
    <View testID={`chat-label-${kind}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 20, paddingHorizontal: 7, borderRadius: 10, backgroundColor: c.cloud, boxShadow: `inset 0 0 0 1px ${c.frostLine}` }}>
      {kind === 'room' ? null : <Icon name="agents" size={13} color={c.ink2} />}
      <Text style={{ fontFamily: fonts.uiMedium, fontSize: 11.5, color: c.ink2 }}>{words}</Text>
    </View>
  )
}

/** Two letters for a Room's picture: its first two words' first letters, or its first two. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '').slice(0, 2)).toUpperCase()
}

/** B57.272 — a group's picture, as avTxt draws it: its initials (on a tint of ink in the list, chat.css .chat .av; on
 * cloud-2 in a header), and its agent's face as a small badge. */
export function GroupPicture({ name, agent, size = 40, testID }: { name: string; agent?: { id: string; name: string } | null; size?: number; testID?: string }) {
  const { c } = useTheme()
  const badge = size > 44 ? 22 : 20
  return (
    <View testID={testID} style={{ width: size, height: size }}>
      <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: size > 44 ? c.tint : c.cloud2 }}>
        <Text style={{ fontFamily: fonts.uiBold, fontSize: size > 44 ? 17 : 15, color: size > 44 ? c.ink : c.ink2 }}>{initials(name)}</Text>
      </View>
      {agent ? (
        <View style={{ position: 'absolute', right: -3, bottom: -3, width: badge, height: badge, borderRadius: badge / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: c.page }}>
          <Face agent={agent} size={badge - 4} />
        </View>
      ) : null}
    </View>
  )
}

function Picture({ row }: { row: ListRow }) {
  const { c } = useTheme()
  // A person's picture is their initials on a tint of ink.
  if (row.kind === 'person')
    return (
      <View testID="chat-person-picture" style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.tint }}>
        <Text style={{ fontFamily: fonts.uiBold, fontSize: 17, color: c.ink }}>{initials(row.name)}</Text>
      </View>
    )
  if (row.kind === 'agent') return <Face agent={row} state={row.state === 'paused' ? 'asleep' : 'happy'} size={52} />
  // B57.272 — a group's is its initials with its agent's face as a small badge (avTxt).
  if (row.kind === 'group') return <GroupPicture name={row.name} agent={row.agent} size={52} testID="chat-group-picture" />
  if (row.kind === 'help') return <Image accessibilityIgnoresInvertColors source={require('../../assets/logo/app-icon-120.png')} style={{ width: 52, height: 52, borderRadius: 26 }} />
  return (
    <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 17, color: c.ink2 }}>{initials(row.name)}</Text>
    </View>
  )
}

/** Where a row opens: an agent's chat (B68.16), a person's (B68.30), Talyvor Help's chat, or a Room's screen (B68.19). */
function opens(row: ListRow): () => void {
  if (row.kind === 'person') return () => router.push({ pathname: '/people/[id]', params: { id: row.id } })
  if (row.kind === 'group') return () => router.push({ pathname: '/groups/[id]', params: { id: row.id } })
  if (row.kind === 'agent') return () => router.push({ pathname: '/chats/[id]', params: { id: row.id } })
  if (row.kind === 'help') return () => router.push('/help')
  return () => router.push({ pathname: '/rooms/[id]', params: { id: row.id } })
}

/** One row, 72 high: the picture, then the name, its label and the time, over the line and its count. */
export function ChatListRow({ row, first }: { row: ListRow; first: boolean }) {
  const { c } = useTheme()
  const count = row.waiting > 0 ? row.waiting : row.unread
  const loud = count > 0
  const icon = lineIcon(row)
  const iconTone = row.kind !== 'person' && row.kind !== 'group' && row.line === 'request' ? c.tangerineInk : c.ink3
  const time = row.kind === 'help' || !row.at ? null : chatWhen(row.at)
  const open = opens(row)
  const label = row.kind === 'agent' ? 'AI agent' : row.kind === 'help' ? 'AI' : row.kind === 'room' ? 'Room' : null
  const said = [row.name, label, row.preview, time, row.waiting ? `${row.waiting} waiting` : row.unread ? `${row.unread} unread` : null]
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72 }}>
      <Picture row={row} />
      <View style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', justifyContent: 'center', gap: 3, borderTopWidth: first ? 0 : 1, borderTopColor: c.hairline, paddingVertical: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: loud ? fonts.uiHeavy : fonts.uiBold, fontSize: 16, color: c.ink }}>
            {row.name}
          </Text>
          {row.kind === 'person' || row.kind === 'group' ? null : <KindLabel kind={row.kind} />}
          <View style={{ flex: 1 }} />
          {time ? <Text style={{ fontFamily: loud ? fonts.uiMedium : fonts.ui, fontSize: 12.5, color: loud ? c.ink : c.ink3, fontVariant: ['tabular-nums'] }}>{time}</Text> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {icon ? <Icon name={icon} size={16} color={iconTone} /> : null}
          <Text numberOfLines={1} style={{ flex: 1, fontFamily: loud ? fonts.uiMedium : fonts.ui, fontSize: 14, color: loud ? c.ink : c.ink3, fontVariant: ['tabular-nums'] }}>
            {row.preview}
          </Text>
          {loud ? (
            <View testID={row.waiting > 0 ? 'chat-count-waiting' : 'chat-count-unread'} style={{ minWidth: 24, height: 24, paddingHorizontal: 7, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: row.waiting > 0 ? c.tangerine : c.ink }}>
              <Text style={{ fontFamily: fonts.uiBold, fontSize: 12.5, color: row.waiting > 0 ? '#111216' : c.page, fontVariant: ['tabular-nums'] }}>{count}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  )
  return (
    <Press kind="row" accessibilityRole="link" accessibilityLabel={said.filter(Boolean).join(', ')} onPress={open}>
      {body}
    </Press>
  )
}

/** The list: one frosted card of rows, or what it says when there are none. */
export function ChatList({ rows, filter, search }: { rows: readonly ListRow[]; filter: ChatFilter; search: string }) {
  const shown = shownChats(rows, filter, search)
  if (shown.length === 0)
    return (
      <Card tight>
        <Body muted>{emptyWords(filter, search)}</Body>
      </Card>
    )
  return (
    <View testID="chat-list">
      <Card tight>
        <View style={{ marginVertical: -10, marginHorizontal: -2 }}>
          {shown.map((r, i) => (
            <ChatListRow key={`${r.kind}:${r.id}`} row={r} first={i === 0} />
          ))}
        </View>
      </Card>
    </View>
  )
}

/** The search field the header's Search opens above the money strip: it filters by name as you type. */
export function ChatSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 22, paddingHorizontal: 14, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      <Icon name="search" size={18} color={c.ink3} />
      <TextInput
        autoFocus
        placeholder="Search chats"
        placeholderTextColor={c.ink3}
        value={value}
        onChangeText={onChange}
        style={{ flex: 1, fontFamily: fonts.ui, fontSize: 15, color: c.ink }}
      />
    </View>
  )
}

/** One row of New or New chat, as the reference's rows in a card: a round picture, its name and one line, and the
 * chevron, with a hairline over every row but the first (B57.265). B57.272: `checked` makes it a check of a person
 * picker (New group), the chevron's place a round check; `right` puts something else there; `onPress` none, a row
 * that only tells. */
export function PickRow({
  picture,
  title,
  line,
  label,
  first,
  onPress,
  checked,
  right,
  disabled,
}: {
  picture: ReactNode
  title: string
  line?: string
  label: string
  first: boolean
  onPress?: () => void
  checked?: boolean
  right?: ReactNode
  disabled?: boolean
}) {
  const { c } = useTheme()
  const end =
    checked === undefined ? (
      (right ?? (onPress ? <Icon name="chev" size={16} color={c.ink3} /> : null))
    ) : (
      <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: checked ? c.ink : 'transparent', borderWidth: 1.5, borderColor: checked ? c.ink : c.control }}>
        {checked ? <Icon name="check" size={14} color={c.page} /> : null}
      </View>
    )
  return (
    <Press
      kind="row"
      accessibilityRole={checked === undefined ? (onPress ? 'link' : undefined) : 'checkbox'}
      accessibilityState={checked === undefined ? { disabled } : { checked, disabled }}
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled || !onPress}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>{picture}</View>
        <View style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.hairline, paddingVertical: 11 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text numberOfLines={1} style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>
              {title}
            </Text>
            {line ? <Text style={{ fontFamily: fonts.ui, fontSize: 13.5, color: c.ink3 }}>{line}</Text> : null}
          </View>
          {end}
        </View>
      </View>
    </Press>
  )
}

/** The rows of New or New chat in one frosted card, as SH.newChat and SH.pickPerson draw them. */
export function PickCard({ testID, children }: { testID: string; children: ReactNode }) {
  return (
    <Card tight testID={testID}>
      <View style={{ marginVertical: -10, marginHorizontal: -2 }}>{children}</View>
    </Card>
  )
}

/** New, from the header's plus (SH.newChat): New agent, New chat and Scan a code. New chat turns the sheet into the
 * person's contacts on Talyvor (SH.pickPerson), each opening their chat; with none yet, Scan a code adds one. */
export function NewSheet({ open, onClose, people }: { open: boolean; onClose: () => void; people: readonly ChatPerson[] | null }) {
  const { c } = useTheme()
  const [picking, setPicking] = useState(false)
  const close = () => {
    setPicking(false)
    onClose()
  }
  const go = (to: Parameters<typeof router.push>[0]) => {
    close()
    router.push(to)
  }
  const mark = (icon: IconName) => <Icon name={icon} size={20} color={c.ink} />
  const scan = (first: boolean) => <PickRow picture={mark('scan')} title="Scan a code" line="Add a person, pay, or link a device" label="Scan a code" first={first} onPress={() => go('/code?tab=scan')} />
  return (
    <BottomSheet visible={open} onClose={close} edge={false}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
          {picking ? 'New chat' : 'New'}
        </Text>
        {picking ? null : <MoneyLabel capability={HOME_MONEY} />}
      </View>
      {picking ? (
        <View testID="new-chat-people" style={{ gap: 14 }}>
          <Body muted>Your contacts on Talyvor.</Body>
          <PickCard testID="new-chat-card">
            {people?.length
              ? people.map((p, i) => {
                  const name = p.name || p.handle
                  return (
                    <PickRow
                      key={p.id}
                      picture={<Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink2 }}>{initials(name)}</Text>}
                      title={name}
                      line={p.identity_checked ? 'Identity checked' : `@${p.handle}`}
                      label={[name, p.identity_checked ? 'Identity checked' : null].filter(Boolean).join(', ')}
                      first={i === 0}
                      onPress={() => go({ pathname: '/people/[id]', params: { id: p.id } })}
                    />
                  )
                })
              : scan(true)}
          </PickCard>
        </View>
      ) : (
        <PickCard testID="new-sheet-card">
          <PickRow picture={mark('agents')} title="New agent" line="Its own account, card and limits" label="New agent" first onPress={() => go('/agents/new')} />
          <PickRow picture={mark('chats')} title="New chat" line="With someone on Talyvor" label="New chat" first={false} onPress={() => setPicking(true)} />
          <PickRow picture={mark('users')} title="New group" line="People and agents" label="New group" first={false} onPress={() => go('/groups/new')} />
          {scan(false)}
        </PickCard>
      )}
    </BottomSheet>
  )
}
