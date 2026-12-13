import { type Agent, BffError, type ChatGroupInvite, type ChatGroupPerson, type ChatJoinRequest, type ChatPerson, refusalText } from '@talyvor/bff-client'
import { useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { Share, Text, View } from 'react-native'

import { REPLY_POLL_MS } from '@/components/agent-thread'
import { KindLabel } from '@/components/chat-list'
import { Face } from '@/components/face'
import { GroupComposer, GroupHeader, GroupThread, groupWho } from '@/components/group-thread'
import { Icon } from '@/components/icon'
import { BottomSheet } from '@/components/pay-sheet'
import { initials } from '@/components/person-thread'
import { Body, Button, LoadState, Row, Screen } from '@/components/ui'
import { addAsker, addMyAgent, addToGroup, type GroupView, inviteLink, markGroupRead, openGroupChat, removeFromGroup, sendGroupWords, setGroupRole } from '@/group-chat'
import { thisChatDevice } from '@/chat-device'
import { chatsOnThisPhone } from '@/person-chat'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// B68.43 — a group on the phone (CHAT-DESIGN.md section 8, screen 6, without the pot), opened by its MLS group id: read
// on the phone every few seconds while it is open, words encrypted on the phone before anything leaves it. The header
// opens the group's people: an admin adds and removes people, makes them admin, shares an invite link through the phone's
// share sheet and answers asks to join; only an agent's owner sees Add my agent. Lens decides who may: its no is shown.

const said = (err: unknown) => (err instanceof BffError ? refusalText(err) : err instanceof Error ? err.message : 'Nothing changed. Check your connection and try again.')

export default function GroupChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { client } = useSession()
  const { c } = useTheme()
  const [g, setG] = useState<GroupView | null>(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [people, setPeople] = useState(false)

  const read = useCallback(async () => {
    try {
      const got = await openGroupChat(client, id)
      setG(got)
      setError('')
      if (got.unread) await markGroupRead(id)
    } catch (err) {
      setError(said(err))
    }
  }, [client, id])

  useEffect(() => {
    if (!chatsOnThisPhone()) return
    const first = setTimeout(() => void read(), 0)
    const t = setInterval(() => void read(), REPLY_POLL_MS)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  }, [read])

  const send = async () => {
    const words = text.trim()
    if (!words || sending) return
    setSending(true)
    try {
      const line = await sendGroupWords(client, id, words)
      setG((now) => (now ? { ...now, lines: [...now.lines, line] } : now))
      setText('')
      setError('')
    } catch (err) {
      setError(said(err))
    } finally {
      setSending(false)
    }
  }

  const name = g?.name || 'Group'
  return (
    <Screen
      backdrop="calm"
      toEnd
      header={<GroupHeader name={name} who={g ? groupWho(g) : ''} onPeople={g ? () => setPeople(true) : undefined} />}
      footer={g && g.you ? <GroupComposer name={name} text={text} onText={setText} sending={sending} onSend={() => void send()} /> : undefined}>
      {chatsOnThisPhone() ? null : <Body muted>Encrypted chats need the Talyvor app on a phone.</Body>}
      <LoadState loading={chatsOnThisPhone() && !g && !error} error={null} />
      {g ? <GroupThread g={g} /> : null}
      {g && !g.you ? <Body muted>You are not in this group any more.</Body> : null}
      {error ? <Body style={{ color: c.danger }}>{error}</Body> : null}
      {g ? <PeopleSheet open={people} onClose={() => setPeople(false)} g={g} onChanged={() => void read()} /> : null}
    </Screen>
  )
}

/** The group's people: each with their role; for an admin, what they may change; the invite link; Add my agent. */
function PeopleSheet({ open, onClose, g, onChanged }: { open: boolean; onClose: () => void; g: GroupView; onChanged: () => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const admin = g.you?.role === 'admin'
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [picked, setPicked] = useState<ChatGroupPerson | null>(null)
  const [adding, setAdding] = useState(false)
  const [contacts, setContacts] = useState<ChatPerson[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [invites, setInvites] = useState<ChatGroupInvite[]>([])
  const [asks, setAsks] = useState<ChatJoinRequest[]>([])

  const readMore = useCallback(async () => {
    void client.chatContacts().then((r) => setContacts(r.contacts ?? []), () => undefined)
    // Only the agent's owner sees Add my agent: the agents of the person's own workspace.
    void client.book().then((b) => setAgents((b.agents ?? []).filter((a) => !a.archived_at)), () => undefined)
    if (!admin) return
    const me = await thisChatDevice()
    if (!me) return
    void client.chatGroupInvites(me, g.group).then(setInvites, () => undefined)
    void client.chatJoinRequests(me, g.group).then(setAsks, () => undefined)
  }, [client, admin, g.group])
  useEffect(() => {
    if (open) void readMore()
  }, [open, readMore])

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    setNote('')
    try {
      await work()
      setNote(done ?? '')
      setPicked(null)
      setAdding(false)
      onChanged()
      void readMore()
    } catch (err) {
      setNote(said(err))
    } finally {
      setBusy(false)
    }
  }

  const share = () =>
    run(async () => {
      const me = await thisChatDevice()
      if (!me) throw new Error('Encrypted chats are not on for this phone yet.')
      const made = await client.createChatGroupInvite(me, g.group)
      if (!made.token) throw new Error('No link was made. Try again.')
      await Share.share({ message: `Join ${g.name || 'my group'} on Talyvor: ${inviteLink(made.token)}` })
    })

  const switchOff = (invite: ChatGroupInvite) =>
    run(async () => {
      const me = await thisChatDevice()
      if (me) await client.switchOffChatGroupInvite(me, g.group, invite.id)
    }, 'That link no longer works.')

  const decline = (ask: ChatJoinRequest) =>
    run(async () => {
      const me = await thisChatDevice()
      if (me) await client.declineChatJoinRequest(me, g.group, ask.id)
    })

  const inGroup = new Set(g.people.flatMap((p) => (p.person ? [p.person] : [])))
  const agentsIn = new Set(g.people.flatMap((p) => (p.agent ? [p.agent.id] : [])))
  // Add my agent: an agent of this person's own that is not in the group yet.
  const mine = agents.filter((a) => !agentsIn.has(a.id))
  const nameOf = (p: ChatGroupPerson) => (p.agent ? p.agent.name : p.you ? 'You' : (p.person && g.names[p.person]) || 'Someone')

  return (
    <BottomSheet visible={open} onClose={onClose} edge={false} testID="gchat-people">
      <View style={{ gap: 14 }}>
        <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
          {g.name || 'Group'}
        </Text>
        <Body muted>{`${g.people.length} in this group`}</Body>
        <View style={{ borderRadius: 18, paddingHorizontal: 16, paddingVertical: 2, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
          {g.people.map((p, i) => (
            <Row
              key={p.agent?.id ?? p.person ?? `p${i}`}
              first={i === 0}
              left={
                p.agent ? (
                  <Face agent={{ id: p.agent.id, name: p.agent.name }} size={40} />
                ) : (
                  <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
                    <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink2 }}>{initials(nameOf(p))}</Text>
                  </View>
                )
              }
              title={nameOf(p)}
              sub={p.agent ? `${p.agent.owner_name || 'Its owner'}’s agent` : p.role === 'admin' ? 'Admin' : undefined}
              right={p.agent ? <KindLabel kind="agent" /> : admin && !p.you ? <Icon name="chev" color={c.ink3} /> : undefined}
              onPress={admin && !p.you ? () => setPicked(p) : undefined}
            />
          ))}
        </View>
        {admin && asks.length ? (
          <View testID="gchat-asks" style={{ gap: 8 }}>
            <Body>Asked to join</Body>
            {asks.map((a) => (
              <View key={a.id} style={{ gap: 6 }}>
                <Body muted>{`${a.person.name || a.person.handle} · @${a.person.handle}`}</Body>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Button label="Decline" disabled={busy} onPress={() => void decline(a)} />
                  </View>
                  <View style={{ flex: 1.5 }}>
                    <Button primary label="Add" disabled={busy} onPress={() => void run(() => addAsker(client, g.group, a.person.id))} />
                  </View>
                </View>
              </View>
            ))}
          </View>
        ) : null}
        {admin ? <Button primary icon="share" label="Share an invite link" disabled={busy} onPress={() => void share()} /> : null}
        {admin && invites.length ? (
          <View testID="gchat-invites" style={{ gap: 6 }}>
            {invites.map((v) => (
              <Button key={v.id} label={`Switch off a link · ${v.used} of ${v.uses} used`} disabled={busy} onPress={() => void switchOff(v)} />
            ))}
          </View>
        ) : null}
        {admin ? <Button label="Add people" disabled={busy} onPress={() => setAdding((a) => !a)} /> : null}
        {adding ? (
          <View testID="gchat-add-people" style={{ gap: 6 }}>
            {contacts.filter((p) => !inGroup.has(p.id)).length ? (
              contacts
                .filter((p) => !inGroup.has(p.id))
                .map((p) => <Button key={p.id} label={`Add ${p.name || p.handle}`} disabled={busy} onPress={() => void run(() => addToGroup(client, g.group, [p.id]))} />)
            ) : (
              <Body muted>Everyone in your contacts is here.</Body>
            )}
          </View>
        ) : null}
        {mine.map((a) => (
          <Button key={a.id} icon="agents" label={`Add my agent ${a.name}`} disabled={busy} onPress={() => void run(() => addMyAgent(client, g.group, a.id))} />
        ))}
        {note ? <Body style={{ color: c.ink2 }}>{note}</Body> : null}
      </View>
      <BottomSheet visible={!!picked} onClose={() => setPicked(null)} edge={false} testID="gchat-person">
        {picked ? (
          <View style={{ gap: 10 }}>
            <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 22, color: c.ink }}>
              {nameOf(picked)}
            </Text>
            {picked.person && !picked.agent ? (
              picked.role === 'admin' ? (
                <Button label="Make a member" disabled={busy} onPress={() => void run(() => setGroupRole(client, g.group, picked.person!, 'member'))} />
              ) : (
                <Button label="Make admin" disabled={busy} onPress={() => void run(() => setGroupRole(client, g.group, picked.person!, 'admin'))} />
              )
            ) : null}
            <Button
              variant="danger"
              label="Remove from the group"
              disabled={busy}
              onPress={() => void run(() => removeFromGroup(client, g.group, picked.agent ? { agent: picked.agent.id } : { person: picked.person ?? undefined }))}
            />
            <Button label="Not now" variant="outline" onPress={() => setPicked(null)} />
            {note ? <Body style={{ color: c.danger }}>{note}</Body> : null}
          </View>
        ) : null}
      </BottomSheet>
    </BottomSheet>
  )
}
