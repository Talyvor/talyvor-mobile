import { BffError, type BffClient, type ChatGroupAgent, type ChatWhoMayAsk, refusalText } from '@talyvor/bff-client'
import { useState } from 'react'
import { View } from 'react-native'

import { PickCard, PickRow } from '@/components/chat-list'
import { Face } from '@/components/face'
import { Body, Button, Chip, Eyebrow } from '@/components/ui'
import { setWhoMayAsk, whoMayAskWords } from '@/group-chat'
import { useTheme } from '@/theme'

// B68.104 — who may ask a group's agent, on the phone's People sheet, as the web draws it (suite B68.103) over Lens
// B68.102. An agent no admin has approved yet reads "Waiting for an admin". An admin of the group approves it with a
// choice, "Everyone here can ask it" or "Only <owner> can ask it", and changes it here any time; the change goes from this
// phone's chat device, as every admin's change to the group does. Everyone else only reads who may ask it.

const said = (err: unknown) => (err instanceof BffError ? refusalText(err) : err instanceof Error ? err.message : 'Nothing changed. Check your connection and try again.')

/** owner: the agent's owner as this person calls them ("you" when it is theirs). admin: this person is the group's admin. */
export function AgentAsk({ client, group, agent, owner, admin, onChanged }: { client: BffClient; group: string; agent: ChatGroupAgent; owner: string; admin: boolean; onChanged: () => void }) {
  const { c } = useTheme()
  const now: ChatWhoMayAsk = agent.who_may_ask ?? 'pending'
  const pending = now === 'pending'
  const [picked, setPicked] = useState<ChatWhoMayAsk | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  const set = async (who: ChatWhoMayAsk) => {
    setBusy(true)
    setNote('')
    try {
      await setWhoMayAsk(client, group, agent.id, who)
      setPicked(null)
      onChanged()
    } catch (err) {
      setNote(said(err))
    } finally {
      setBusy(false)
    }
  }

  if (!admin)
    return (
      <View testID="gchat-agent-ask">
        {pending ? <Chip tone="wait">{whoMayAskWords(now, owner)}</Chip> : <Body muted>{whoMayAskWords(now, owner)}</Body>}
      </View>
    )
  return (
    <View testID="gchat-agent-ask" style={{ gap: 8 }}>
      {pending ? <Chip tone="wait">{whoMayAskWords(now, owner)}</Chip> : null}
      <Eyebrow>{`Who can ask ${agent.name}`}</Eyebrow>
      <PickCard testID="gchat-agent-ask-card">
        {(['everyone', 'owner'] as const).map((who, i) => (
          <PickRow
            key={who}
            first={i === 0}
            picture={<Face agent={{ id: agent.id, name: agent.name }} size={40} />}
            title={whoMayAskWords(who, owner)}
            label={whoMayAskWords(who, owner)}
            checked={(pending ? picked : now) === who}
            disabled={busy}
            onPress={() => (pending ? setPicked(who) : who !== now && void set(who))}
          />
        ))}
      </PickCard>
      {pending ? <Button primary label="Approve" disabled={!picked || busy} onPress={() => picked && void set(picked)} /> : null}
      {note ? <Body style={{ color: c.danger }}>{note}</Body> : null}
    </View>
  )
}
