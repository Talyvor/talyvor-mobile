import { BffError, type ChatPerson, refusalText } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'

import { TitleBar } from '@/components/group-thread'
import { PickCard, PickRow } from '@/components/chat-list'
import { initials } from '@/components/person-thread'
import { Body, Button, Field, LoadState, Screen } from '@/components/ui'
import { createGroup } from '@/group-chat'
import { chatDeviceOn, chatsOnThisPhone } from '@/person-chat'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// B68.43 — New group, from New on the chat list: a name, sealed on the phone, and the people from the person's
// contacts. The person who makes it is its first admin. An agent joins once its owner, in the group, adds it.
// B57.272 — in Pocket: the contacts are the person picker's rows (SH.pickPerson) in one card, each with a check.

export default function NewGroupScreen() {
  const { client } = useSession()
  const { c } = useTheme()
  const [contacts, setContacts] = useState<ChatPerson[] | null>(null)
  const [on, setOn] = useState<boolean | null>(null)
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void client.chatContacts().then((r) => setContacts(r.contacts ?? []), () => setContacts([]))
    if (chatsOnThisPhone()) void chatDeviceOn().then(setOn, () => setOn(false))
  }, [client])

  const pick = (id: string) =>
    setChosen((now) => {
      const next = new Set(now)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const make = async () => {
    setBusy(true)
    setError('')
    try {
      const group = await createGroup(client, name, [...chosen])
      router.replace({ pathname: '/groups/[id]', params: { id: group } })
    } catch (err) {
      setError(err instanceof BffError ? refusalText(err) : err instanceof Error ? err.message : 'No group was made. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen header={<TitleBar title="New group" />}>
      {!chatsOnThisPhone() ? <Body muted>Encrypted chats need the Talyvor app on a phone.</Body> : null}
      {on === false ? (
        <View style={{ gap: 12 }}>
          <Body>Turn on encrypted chats on this phone. If you already chat on another phone, it approves this one.</Body>
          <Button primary label="Your devices" onPress={() => router.push('/settings/devices')} />
        </View>
      ) : null}
      {on ? (
        <View style={{ gap: 16 }}>
          <Field label="Name" placeholder="Lisbon trip" value={name} onChangeText={setName} maxLength={100} />
          <Body muted>Only the people in the group can read its name.</Body>
          <LoadState loading={!contacts} error={null} />
          {contacts && !contacts.length ? <Body muted>Add people to your contacts first. Scan their code from New.</Body> : null}
          {contacts?.length ? (
            <PickCard testID="new-group-people">
              {contacts.map((p, i) => {
                const shown = p.name || p.handle
                const line = p.identity_checked ? 'Identity checked' : `@${p.handle}`
                return (
                  <PickRow
                    key={p.id}
                    picture={<Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink2 }}>{initials(shown)}</Text>}
                    title={shown}
                    line={line}
                    label={`${shown}, ${line}`}
                    first={i === 0}
                    checked={chosen.has(p.id)}
                    onPress={() => pick(p.id)}
                  />
                )
              })}
            </PickCard>
          ) : null}
          <Button primary label={chosen.size ? `Make the group with ${chosen.size}` : 'Make the group'} disabled={busy || !name.trim() || !chosen.size} onPress={() => void make()} />
          {error ? <Body style={{ color: c.danger }}>{error}</Body> : null}
        </View>
      ) : null}
    </Screen>
  )
}
