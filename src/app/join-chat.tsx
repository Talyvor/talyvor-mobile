import { BffError, refusalText } from '@talyvor/bff-client'
import * as Linking from 'expo-linking'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'

import { TitleBar } from '@/components/group-thread'
import { Icon } from '@/components/icon'
import { Body, Button, Card, LoadState, Note, Screen } from '@/components/ui'
import { inviteToken } from '@/group-chat'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// B68.43 — an invite link to a group, opened on the phone (Lens B68.38): it shows only how many people the group has and
// who invited, never who they are, and Ask to join asks; an admin's phone then adds this person's devices. The token is
// read from the link's fragment and goes to Lens only in a body.
// B57.272 — in Pocket: what the link says in one card under a group's round picture, as the person's chat's header
// draws a picture, and the ask, once made, as a note.

export default function JoinChatScreen() {
  const { client } = useSession()
  const { c } = useTheme()
  const url = Linking.useLinkingURL()
  const token = url ? inviteToken(url) : null
  const [preview, setPreview] = useState<{ members: number; inviter: string } | 'gone' | null>(null)
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token) return
    void client.openChatInvite(token).then(setPreview, () => setPreview('gone'))
  }, [client, token])

  const ask = async () => {
    if (!token) return
    setBusy(true)
    setError('')
    try {
      await client.joinChatByInvite(token)
      setAsked(true)
    } catch (err) {
      setError(err instanceof BffError ? refusalText(err) : 'Not asked. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen header={<TitleBar title="Join a group" />}>
      {!token || preview === 'gone' ? <Body muted>This invite link doesn’t work any more. Ask for a new one.</Body> : null}
      <LoadState loading={!!token && !preview} error={null} />
      {preview && preview !== 'gone' ? (
        <View style={{ gap: 14 }}>
          <Card testID="join-chat-card">
            <View style={{ alignItems: 'center', gap: 10, paddingVertical: 6 }}>
              <View style={{ width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
                <Icon name="users" size={30} color={c.ink} />
              </View>
              <Text style={{ textAlign: 'center', fontFamily: fonts.uiMedium, fontSize: 16, lineHeight: 22, color: c.ink }}>{`${preview.inviter || 'Someone'} invited you to a group of ${preview.members} on Talyvor.`}</Text>
            </View>
          </Card>
          {asked ? (
            <Note icon="clock" testID="join-chat-asked">
              You asked to join. You are in once an admin adds you.
            </Note>
          ) : (
            <Button primary label="Ask to join" disabled={busy} onPress={() => void ask()} />
          )}
          {error ? <Body style={{ color: c.danger }}>{error}</Body> : null}
        </View>
      ) : null}
    </Screen>
  )
}
