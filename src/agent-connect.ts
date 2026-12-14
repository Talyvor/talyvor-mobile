import { CURRENCY_WORDS, formatMinor, type AgentAsk, type AgentConnected, type AgentConnectView, type BffClient } from '@talyvor/bff-client'

import { biometricName, keyGone, keyGoneText, phoneKey, signWithThisPhone } from './keys'

// B68.61 — screen 10 (CHAT-DESIGN.md section 8): Connect an agent, opened from a scanned agent's code. A scan only reads:
// Lens (B68.60) answers what the agent is, what it asks for and the challenge for exactly that request, and the sheet
// waits. Only Connect with Face ID makes this phone's approval key sign, and it signs exactly that challenge; a failed or
// cancelled check signs nothing and sends nothing. Not now sends nothing at all.

/** What an agent's code starts with (Lens economy.AgentConnectCodePrefix). */
const AGENT_CODE = 'talyvor-agent-v1:'
/** Lens reads a code of up to 16 KB; a longer one is not an agent's. */
const MAX_CODE = 8 << 10

/** The kinds of thing an agent may ask for, in the sheet's order. */
const KINDS: readonly AgentAsk['kind'][] = ['account', 'card', 'pay', 'read_chats']

export const notConnectedText = 'Not connected. Nothing changed.'
export const asksTooMuchText = 'This agent asks for more than an agent can have. Nothing was connected.'

/** A scanned agent's code as it was scanned, or null when it is not one. */
export const readAgentCode = (scanned: string): string | null =>
  scanned.startsWith(AGENT_CODE) && scanned.length > AGENT_CODE.length && scanned.length <= MAX_CODE ? scanned : null

/** Whether the sheet can show every ask exactly as signed: each of the four kinds at most once (Lens's checkAgentAsks),
 * and to pay a whole positive amount in a currency the sheet names. */
const showable = (asks: readonly AgentAsk[]) =>
  asks.every((a) => KINDS.includes(a.kind)) &&
  new Set(asks.map((a) => a.kind)).size === asks.length &&
  asks.every((a) => a.kind !== 'pay' || (Number.isSafeInteger(a.up_to_minor) && a.up_to_minor! > 0 && !!a.currency && a.currency in CURRENCY_WORDS))

/** Reads the agent a code names. Sends nothing that changes anything. One whose asks the sheet can't show whole is
 * refused whole, as Lens refuses it. */
export async function openAgentConnect(client: BffClient, code: string): Promise<AgentConnectView> {
  const view = await client.readAgentConnect(code)
  if (!view.challenge || !showable(view.asks)) throw new Error(asksTooMuchText)
  return view
}

/** One row of "It asks for", in the design's words. */
export type AskRow = { kind: AgentAsk['kind']; title: string; line: string }

/** "It asks for": each thing the agent asks for (openAgentConnect let through each kind once), in the sheet's order. The
 * account is in the currency it asks to pay in. */
export function askRows(asks: readonly AgentAsk[]): AskRow[] {
  const pay = asks.find((a) => a.kind === 'pay')
  const words = pay?.currency ? CURRENCY_WORDS[pay.currency] : undefined
  const row = (a: AgentAsk): AskRow => {
    switch (a.kind) {
      case 'account':
        return { kind: a.kind, title: words ? `Its own account, in ${words}` : 'Its own account', line: 'Empty until you add money' }
      case 'card':
        return { kind: a.kind, title: 'Its own virtual card', line: 'You can freeze it at any time' }
      case 'pay':
        return { kind: a.kind, title: `To pay up to ${formatMinor(a.up_to_minor!, a.currency!)} on its own`, line: 'You set every limit in the next step' }
      case 'read_chats':
        return { kind: a.kind, title: 'To read the chats you add it to', line: 'No other chat' }
    }
  }
  return KINDS.flatMap((k) => asks.filter((a) => a.kind === k).map(row))
}

/** Who built it and what runs it, as the sheet's second line says it. */
export const builtWords = (view: Pick<AgentConnectView, 'built_by' | 'runs_on'>) =>
  [view.built_by && `Built by ${view.built_by}`, view.runs_on && `runs on ${view.runs_on}`].filter(Boolean).join(' · ')

/** What the phone's key prompt says. */
export const connectReason = (name: string) => `Connect ${name}`

/** Connect with Face ID: this phone's approval key signs exactly the read's challenge, and Lens creates the agent with
 * exactly what it asked for. Without the check nothing is signed or sent. */
export async function connectAgent(client: BffClient, code: string, view: AgentConnectView): Promise<AgentConnected> {
  if (!(await phoneKey(client))?.here) throw new Error(`Turn on Approve with ${biometricName} on this phone first. ${notConnectedText}`)
  let assertion
  try {
    assertion = await signWithThisPhone(client, view.challenge, connectReason(view.name))
  } catch (err) {
    throw new Error(keyGone(err) ? keyGoneText : notConnectedText)
  }
  return client.connectAgent(code, assertion)
}
