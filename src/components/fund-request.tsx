import { BffError, formatLXC, type AgentFundRequest } from '@talyvor/bff-client'
import { useCallback, useRef, useState } from 'react'
import { View } from 'react-native'

import { useAccount } from '../account'
import { moneyMoved } from '../effects'
import { biometricName, keyGone, keyGoneText, phoneKey, signWithThisPhone } from '../keys'
import { haptic } from '../motion'
import { useSession } from '../session'
import { play } from '../sound'
import { fonts } from '../theme'
import { Facts } from './approval-card'
import { Face } from './face'
import { Money } from './money'
import { BottomSheet } from './pay-sheet'
import { Body, Button, Headline, useLoad } from './ui'

// B28.475 — the phone's twin of the web's B28.471 (talyvor-suite FundRequestSheet.tsx), with its words: the approval link
// the owner's SDK and the owner_fund_agent tool answer (Lens B28.73), https://app.talyvor.com/agents/<agent id>?fund_request=<id>,
// opens over the agent's screen a sheet with the amount, the agent and who asked, Approve and Decline. Approving moves
// money, so on a phone it is made only signed (B50.10): Face ID or a fingerprint over the challenge Lens B50.67 writes
// for exactly this request, and only once that challenge names the amount and the agent the sheet shows. Declining moves
// nothing and sends no body. One press decides once; a decided one says how it was decided.

/** "29 Nov at 09:17", on this phone's clock. */
function whenText(iso: string): string {
  const d = new Date(iso)
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} at ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`
}

/** Who filed or decided it, in words, from Lens's "<method>:user:<id>:key:<id>:role:<role>". */
function whoText(by: string | undefined, me: string, keys: { id: string; name: string }[]): string {
  const parts = (by ?? '').split(':')
  const after = (name: string) => {
    const i = parts.indexOf(name)
    return i >= 0 ? (parts[i + 1] ?? '') : ''
  }
  const key = after('key')
  if (key) {
    const name = keys.find((k) => k.id === key)?.name
    return name ? `Your key “${name}”` : 'A key of this workspace'
  }
  if (parts[0] === 'connect') return 'An assistant you connected'
  const user = after('user')
  if (user && user === me) return 'You'
  if (user) return 'A person in this workspace'
  return 'Someone in this workspace'
}

/** What went wrong, in words: never Lens's sentence or a µLXC count. */
function refusal(err: unknown): string {
  if (keyGone(err)) return keyGoneText
  if (err instanceof BffError && err.status === 401) return 'Nothing was decided. Sign in again, then try once more.'
  if (err instanceof BffError && err.status === 403) return 'Only the owner, an admin or Finance can decide this, signed in. Nothing moved.'
  if (err instanceof BffError && err.status === 409) return 'This can’t be approved: the company’s account may not hold enough. Nothing moved.'
  return 'Nothing was decided. You can try again.'
}

/** Thrown before anything is signed or sent: its message is the sheet's sentence. */
class NotSigned extends Error {}

/** The fund request `id` asks for, over the agent's screen, until `onClose`. */
export function FundRequestSheet({ id, agent, onClose, onDecided }: { id: string; agent: { id: string; name: string; colour?: string; face?: string; picture?: string }; onClose: () => void; onDecided: () => void }) {
  const { client, peg } = useSession()
  const { shows } = useAccount(client)
  const load = useCallback(async () => {
    const [request, me, keys, book] = await Promise.all([
      client.fundRequest(id),
      // Who asked is said in words; unread, the words that need none are said.
      client.authMe().catch(() => null),
      client.workspaceKeys().catch(() => null),
      client.book().catch(() => null),
    ])
    return { request, me: me?.user?.sub ?? '', keys: keys ?? [], holds: book?.unallocated_ulxc }
  }, [client, id])
  const { data, error } = useLoad(load)
  const [done, setDone] = useState<AgentFundRequest | null>(null)
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  // One press decides once: a second press before the first answer sends nothing.
  const sent = useRef(false)

  const r = done ?? data?.request
  // A link for another agent's request opens on the agent it names, never this one.
  const name = r && r.agent_id !== agent.id ? 'Your agent' : agent.name
  const who = (by: string | undefined) => whoText(by, data?.me ?? '', data?.keys ?? [])
  const ours = shows?.owner === 'Your account' ? 'your account' : 'your company’s account'

  const decide = async (decision: 'approve' | 'decline') => {
    if (sent.current || !r) return
    sent.current = true
    setBusy(true)
    setSaid('')
    try {
      let got: AgentFundRequest
      if (decision === 'approve') {
        // A key made in another workspace is no key here: Lens refuses it.
        const key = await phoneKey(client)
        if (!key) throw new NotSigned(`Approving takes ${biometricName} on this phone. Turn it on in Approvals, then try again. Nothing moved.`)
        if (!key.here) throw new NotSigned(`Approving with ${biometricName} is off for this workspace. Nothing moved.`)
        const c = await client.fundRequestChallenge(r.id)
        // Lens's challenge binds only the request's id, so the key signs only for the amount and the agent shown here.
        if (c.fund_request.id !== r.id || c.fund_request.agent_id !== r.agent_id || c.fund_request.amount_ulxc !== r.amount_ulxc)
          throw new NotSigned('What you were asked to sign is not what was shown, so nothing was signed. Nothing moved.')
        got = await client.approveFundRequest(r.id, await signWithThisPhone(client, c.challenge, `Approve ${formatLXC(r.amount_ulxc, peg)} for ${name}`))
        haptic('success')
        play('approved')
        moneyMoved('approved')
      } else {
        got = await client.declineFundRequest(r.id)
        play('declined')
      }
      setDone(got)
      onDecided()
    } catch (err) {
      sent.current = false
      if (err instanceof BffError) {
        haptic('warning')
        play('refused')
      }
      setSaid(err instanceof NotSigned ? err.message : refusal(err))
    } finally {
      setBusy(false)
    }
  }

  let body
  if (error) {
    body = (
      <>
        <Headline>Add money</Headline>
        <Body>
          {error instanceof BffError && error.status === 404
            ? 'This workspace has no request to add money at this address.'
            : error instanceof BffError && error.status === 401
              ? 'This request can’t be read until you sign in again.'
              : 'The request could not be read just now. Close this and try again.'}
        </Body>
        <Button variant="secondary" label="Close" onPress={onClose} />
      </>
    )
  } else if (!r) {
    body = (
      <>
        <Headline>Add money</Headline>
        <Body muted>Reading…</Body>
      </>
    )
  } else {
    const pending = r.status === 'pending'
    const by = who(r.decided_by)
    const decidedBy = `${by.charAt(0).toLowerCase()}${by.slice(1)}${r.decided_at ? ` on ${whenText(r.decided_at)}` : ''}`
    const holds = data?.holds
    body = (
      <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Face agent={r.agent_id === agent.id ? agent : { id: r.agent_id, name }} waiting={pending} size={40} />
          <View style={{ flex: 1 }}>
            <Body style={{ fontFamily: fonts.uiBold }}>{`Add money to ${name}`}</Body>
            <Body muted>{holds === undefined ? `From ${ours}` : `From ${ours}. It holds ${formatLXC(holds, peg)}.`}</Body>
          </View>
        </View>
        <Money micros={r.amount_ulxc} peg={peg} size={54} />
        <Facts
          testID="fund-request-facts"
          rows={[
            ['Asked by', who(r.requested_by)],
            ['Asked', whenText(r.created_at)],
          ]}
        />
        {pending ? (
          <>
            <Body muted>This approves this amount only, once.</Body>
            {holds !== undefined && r.amount_ulxc > holds && !said ? (
              <Body>That is more than it holds, so approving it would be refused. Add money to the account first.</Body>
            ) : null}
            {said ? <Body>{said}</Body> : null}
            <Button primary label="Approve" hint="Approving…" disabled={busy} onPress={() => void decide('approve')} />
            <Button variant="secondary" label="Decline" haptic={false} hint="Declining…" disabled={busy} onPress={() => void decide('decline')} />
          </>
        ) : (
          <>
            <Body>
              {r.status === 'approved' ? `Approved by ${decidedBy}. It was added to ${name}.` : `Declined by ${decidedBy}. Nothing moved.`}
            </Body>
            <Button variant="secondary" label="Close" onPress={onClose} />
          </>
        )}
      </>
    )
  }

  return (
    <BottomSheet visible onClose={onClose} testID="fund-request">
      <View style={{ gap: 14 }}>{body}</View>
    </BottomSheet>
  )
}
