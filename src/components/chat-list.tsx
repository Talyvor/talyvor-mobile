import { type ChatRow, type CurrencyAccount } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { Image, Modal, Pressable, Text, TextInput, View } from 'react-native'

import { type Shows } from '@/account'
import { chatWhen } from '@/activity'
import { balancesByCurrency } from '@/balances'
import { Face } from './face'
import { HOME_MONEY } from './home'
import { Icon, type IconName } from './icon'
import { Money } from './money'
import { MoneyLabel } from './money-label'
import { Press } from './press'
import { Body, Card, Sheet } from './ui'
import { fonts, useTheme } from '@/theme'

// B68.15 — the chat list, screen 1 of Talyvor Chat on the phone (CHAT-DESIGN.md section 2, its Phase 1 form): the money
// strip, the filters All, Agents and Rooms, and one frosted card of rows 72 high, from Lens's /api/chats (B68.5). Lens
// words each row's second line and orders the rows (requests waiting first, then the newest, Talyvor Help last); the
// phone draws them. Tangerine is only for your yes; unread is counted in ink.

export type ChatFilter = 'all' | 'agents' | 'rooms'
export const CHAT_FILTERS: { id: ChatFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'agents', label: 'Agents' },
  { id: 'rooms', label: 'Rooms' },
]

/** The rows a filter and a search show, in Lens's order: a filter keeps its kind, a search keeps the names it is in. */
export function shownChats(rows: readonly ChatRow[], filter: ChatFilter, search: string): ChatRow[] {
  const q = search.trim().toLowerCase()
  return rows
    .filter((r) => filter === 'all' || (filter === 'agents' ? r.kind === 'agent' : r.kind === 'room'))
    .filter((r) => !q || r.name.toLowerCase().includes(q))
}

/** What the list says when no row is shown (section 2's empty states). */
export function emptyWords(filter: ChatFilter, search: string): string {
  if (search.trim()) return 'No chat with that name.'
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

/** The money strip: your total, which opens Money, and Pay. The phone has no scanner yet, so Scan is not drawn. */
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
      <RoundButton ink icon="send" label="Pay" onPress={() => router.push('/pay')} />
    </View>
  )
}

/** The second line's icon for what the row is about; a message the agent wrote, and Help's line, have none. */
function lineIcon(r: ChatRow): IconName | null {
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
    case 'message':
      return r.author === 'owner' ? 'check' : null
  }
  return null
}

/** The label beside the name: "AI agent" on every agent (nobody can turn it off), "AI" on Talyvor Help, "Room" on a Room. */
function KindLabel({ kind }: { kind: ChatRow['kind'] }) {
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
function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '').slice(0, 2)).toUpperCase()
}

function Picture({ row }: { row: ChatRow }) {
  const { c } = useTheme()
  if (row.kind === 'agent') return <Face agent={row} state={row.state === 'paused' ? 'asleep' : 'happy'} size={52} />
  if (row.kind === 'help') return <Image accessibilityIgnoresInvertColors source={require('../../assets/logo/app-icon-120.png')} style={{ width: 52, height: 52, borderRadius: 26 }} />
  return (
    <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 17, color: c.ink2 }}>{initials(row.name)}</Text>
    </View>
  )
}

/** Where a row opens. An agent's page until its chat is drawn (B68.16), Talyvor Help's chat; a Room's screen comes with
 * B68.19, so a Room's row opens nothing yet. */
function opens(row: ChatRow): (() => void) | undefined {
  if (row.kind === 'agent') return () => router.push({ pathname: '/agents/[id]', params: { id: row.id } })
  if (row.kind === 'help') return () => router.push('/help')
  return undefined
}

/** One row, 72 high: the picture, then the name, its label and the time, over the line and its count. */
export function ChatListRow({ row, first }: { row: ChatRow; first: boolean }) {
  const { c } = useTheme()
  const count = row.waiting > 0 ? row.waiting : row.unread
  const loud = count > 0
  const icon = lineIcon(row)
  const iconTone = row.line === 'request' ? c.tangerineInk : c.ink3
  const time = row.kind === 'help' || !row.at ? null : chatWhen(row.at)
  const open = opens(row)
  const said = [row.name, row.kind === 'agent' ? 'AI agent' : row.kind === 'help' ? 'AI' : 'Room', row.preview, time, row.waiting ? `${row.waiting} waiting` : row.unread ? `${row.unread} unread` : null]
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72 }}>
      <Picture row={row} />
      <View style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', justifyContent: 'center', gap: 3, borderTopWidth: first ? 0 : 1, borderTopColor: c.hairline, paddingVertical: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: loud ? fonts.uiHeavy : fonts.uiBold, fontSize: 16, color: c.ink }}>
            {row.name}
          </Text>
          <KindLabel kind={row.kind} />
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
  if (!open)
    return (
      <View accessible accessibilityLabel={said.filter(Boolean).join(', ')}>
        {body}
      </View>
    )
  return (
    <Press kind="row" accessibilityRole="link" accessibilityLabel={said.filter(Boolean).join(', ')} onPress={open}>
      {body}
    </Press>
  )
}

/** The list: one frosted card of rows, or what it says when there are none. */
export function ChatList({ rows, filter, search }: { rows: readonly ChatRow[]; filter: ChatFilter; search: string }) {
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

/** New: what you can start from Chats. The phone has no Room maker and no scanner yet, so New agent alone. */
export function NewSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { c } = useTheme()
  const go = () => {
    onClose()
    router.push('/agents/new')
  }
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(17,18,22,0.4)' }}>
        <Pressable accessible={false} style={{ flex: 1 }} onPress={onClose} />
        <Sheet onClose={onClose}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
              New
            </Text>
            <MoneyLabel capability={HOME_MONEY} />
          </View>
          <Press kind="row" accessibilityRole="link" accessibilityLabel="New agent" onPress={go}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}>
              <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
                <Icon name="agents" size={20} color={c.ink} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>New agent</Text>
                <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3 }}>Its own account, card and limits</Text>
              </View>
              <Icon name="chev" size={18} color={c.ink3} />
            </View>
          </Press>
        </Sheet>
      </View>
    </Modal>
  )
}
