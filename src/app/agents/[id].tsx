import { BffError } from '@talyvor/bff-client'
import { router, useLocalSearchParams } from 'expo-router'
import { useCallback } from 'react'

import { AgentView } from '@/components/agent'
import { faceOf } from '@/components/face'
import { FundRequestSheet } from '@/components/fund-request'
import { usePageArrival } from '@/components/picture-flight'
import { Back, Body, LoadState, Screen, useLoad } from '@/components/ui'
import { phoneKey } from '@/keys'
import { useSession } from '@/session'
import { agentColours } from '@/theme'
import { pinnedAgents } from '@/widget-sync'

/** One agent (B57.70): its page in one read, with what it holds, what waits, pause or resume, fund, its widget pin and
 * its rules. */
export default function AgentScreen() {
  // B57.77: the home-screen widget's Resume and Fund land here with the sheet they open.
  // B48.45: an agent's top-up link, /agents/<id>?top_up=<move>, lands here with the top-up it asked for.
  // B28.475: a fund request's approval link, /agents/<id>?fund_request=<request>, lands here with its sheet open.
  const { id, open, top_up: topUp, fund_request: fundRequest } = useLocalSearchParams<{ id: string; open?: string; top_up?: string; fund_request?: string }>()
  const { client } = useSession()
  // B61.79 — the face pressed in the list grows into this page's face once the page has slid in.
  usePageArrival(id)
  const load = useCallback(async () => {
    // Lens answers 404 for an agent that is not in this workspace.
    const gone = (err: unknown) => {
      if (err instanceof BffError && err.status === 404) return null
      throw err
    }
    const [summary, rules, pins, device, schedules] = await Promise.all([
      client.summary(id).catch(gone),
      client.rules(id).catch(gone),
      pinnedAgents(),
      phoneKey(client),
      // B57.253 — the Scheduled payments row's line; without the list the row keeps its own words.
      client.schedules().then(
        (list) => list.schedules ?? [],
        (err: unknown) => {
          if (err instanceof BffError) return null
          throw err
        },
      ),
    ])
    return summary && rules
      ? {
          summary,
          rules,
          pinned: pins.includes(id),
          signs: !!device?.here,
          schedules,
        }
      : 'gone'
  }, [client, id])
  const { data, error, loading, reload } = useLoad(load)
  // B61.71 — the page and its rules take the agent's own colour: Lens's once read, the pick from its id until then.
  // B61.130 — the streams stop and turn grey while this agent is paused, or every agent is.
  const still = !!data && data !== 'gone' && (!!data.summary.agent.paused_at || !!data.summary.all_paused_at)
  const own = agentColours[faceOf(data && data !== 'gone' ? data.summary.agent : { id }).colour]

  return (
    <Screen backdrop="full" agent hues={[own, own]} still={still} onRefresh={reload} refreshing={loading && !!data}>
      <Back home="/" />
      <LoadState loading={loading && !data} error={error} />
      {data === 'gone' ? <Body muted>This agent is not in your workspace.</Body> : null}
      {data && data !== 'gone' ? <AgentView
          data={data}
          onChanged={reload}
          opens={open === 'resume' || open === 'fund' || open === 'take_back' ? open : undefined}
          topUp={topUp || undefined}
          onTopUpClosed={() => router.setParams({ top_up: undefined })}
        /> : null}
      {fundRequest && data && data !== 'gone' ? (
        <FundRequestSheet key={fundRequest} id={fundRequest} agent={data.summary.agent} onDecided={reload} onClose={() => router.setParams({ fund_request: undefined })} />
      ) : null}
    </Screen>
  )
}
