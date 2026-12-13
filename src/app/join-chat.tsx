import { BffError, refusalText } from '@talyvor/bff-client'
import * as Linking from 'expo-linking'
import { useEffect, useState } from 'react'
import { View } from 'react-native'

import { TitleBar } from '@/components/group-thread'
import { Body, Button, LoadState, Screen } from '@/components/ui'
import { inviteToken } from '@/group-chat'
import { useSession } from '@/session'
import { useTheme } from '@/theme'

// B68.43 — an invite link to a group, opened on the phone (Lens B68.38): it shows only how many people the group has and
// who invited, never who they are, and Ask to join asks; an admin's phone then adds this person's devices. The token is
// read from the link's fragment and goes to Lens only in a body.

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
          <Body>{`${preview.inviter || 'Someone'} invited you to a group of ${preview.members} on Talyvor.`}</Body>
          {asked ? (
            <Body>You asked to join. You are in once an admin adds you.</Body>
          ) : (
            <Button primary label="Ask to join" disabled={busy} onPress={() => void ask()} />
          )}
          {error ? <Body style={{ color: c.danger }}>{error}</Body> : null}
        </View>
      ) : null}
    </Screen>
  )
}
