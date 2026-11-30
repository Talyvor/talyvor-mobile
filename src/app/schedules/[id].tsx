import { BffError } from '@talyvor/bff-client'
import { useLocalSearchParams } from 'expo-router'
import { useCallback } from 'react'

import { AgentSchedules } from '@/components/agent-schedules'
import { Back, Body, LoadState, Screen, useLoad } from '@/components/ui'
import { phoneKey } from '@/keys'
import { useSession } from '@/session'

/** B28.481 — one agent's scheduled payments (components/agent-schedules.tsx), from its page's Scheduled payments row. */
export default function AgentSchedulesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { client } = useSession()
  const load = useCallback(async () => {
    const [book, list, payees, device] = await Promise.all([
      client.book(),
      client.schedules(),
      // A standing order names its payee; without the list it reads "a saved payee".
      client.payees().catch((err: unknown) => {
        if (err instanceof BffError) return { payees: null }
        throw err
      }),
      phoneKey(client),
    ])
    const agents = book.agents ?? []
    const agent = agents.find((a) => a.id === id)
    return agent ? { agent, agents, schedules: list.schedules ?? [], payees: payees.payees ?? [], signs: !!device?.here } : 'gone'
  }, [client, id])
  const { data, error, loading, reload } = useLoad(load)
  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <Back home="/" />
      <LoadState loading={loading && !data} error={error} />
      {data === 'gone' ? <Body muted>This agent is not in your workspace.</Body> : null}
      {data && data !== 'gone' ? <AgentSchedules {...data} onChanged={reload} /> : null}
    </Screen>
  )
}
