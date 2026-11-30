import { BffError, refusalText } from '@talyvor/bff-client'
import { useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'

import { useAccount } from '@/account'
import { balancesByCurrency } from '@/balances'
import { AgentCardView, ownerOf } from '@/components/agent-card-screen'
import { faceOf } from '@/components/face'
import { Body, LoadState, Screen, useLoad } from '@/components/ui'
import { useSession } from '@/session'
import { play } from '@/sound'
import { agentColours } from '@/theme'
import { syncWidget } from '@/widget-sync'

// B68.18 — the agent card (CHAT-DESIGN.md section 8, screen 3), opened from the agent's name in its chat's header.

export default function AgentCardScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { client, peg } = useSession()
  const { shows } = useAccount(client)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')

  const load = useCallback(async () => {
    const gone = (err: unknown) => {
      if (err instanceof BffError && err.status === 404) return null
      throw err
    }
    const [summary, rules, workspace, verification] = await Promise.all([
      client.summary(id).catch(gone),
      client.rules(id).catch(gone),
      client.workspaceName().then((w) => w.name, () => ''),
      // Without the checks the owner is named without the identity mark.
      client.verification().catch(() => null),
    ])
    return summary && rules ? { summary, rules, owner: ownerOf(verification, workspace || 'You') } : 'gone'
  }, [client, id])
  const { data, error, loading, reload } = useLoad(load)
  const loaded = data && data !== 'gone' ? data : null
  const paused = !!loaded && (!!loaded.summary.agent.paused_at || !!loaded.summary.all_paused_at)
  const own = agentColours[faceOf(loaded?.summary.agent ?? { id }).colour]
  const held = loaded && shows ? balancesByCurrency(loaded.summary.currency_accounts ?? [], shows) : []

  // Pause, as the agent's page and its chat pause it.
  const pause = async () => {
    if (!loaded) return
    setBusy(true)
    setSaid('')
    try {
      await client.pause(loaded.summary.agent.id, 'Paused from the phone app')
      play('pause')
      reload()
      void syncWidget(client)
    } catch (err) {
      setSaid(refusalText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen backdrop="full" agent hues={[own, own]} still={paused} onRefresh={reload} refreshing={loading && !!data}>
      <LoadState loading={loading && !data} error={error} />
      {data === 'gone' ? <Body muted>This agent is not in your workspace.</Body> : null}
      {loaded ? <AgentCardView summary={loaded.summary} rules={loaded.rules} peg={peg} held={held} owner={loaded.owner} busy={busy} said={said} onPause={() => void pause()} /> : null}
    </Screen>
  )
}
