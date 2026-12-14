// B68.43 — a group in pocket-shots' web export (metro.config.js swaps it in for src/group-chat.ts): the group's
// encryption runs only in the phone's own module, which the web has not, so the shots draw this sample group, Lisbon
// trip, with Dana, Luca, you (its admin) and your agent Juno. memberWords, agentOfIdentity and inviteToken are the app's
// own. Only against the shots BFF.
import { fromBase64url } from '../../src/keys'

if (process.env.EXPO_PUBLIC_BFF_URL !== 'https://bff.pocket-shots.invalid') throw new Error('the pocket-shots group chat loads only against the shots BFF')

const at = (daysAgo, h, m) => {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}

export const GROUP_MAX_PEOPLE = 250

const GROUP = 'g_lisbon'
const ME = 'cp_me'
const juno = { id: 'agt_juno', name: 'Juno', label: 'AI agent', owner: ME, owner_name: 'Nick' }
const since = at(3, 10, 0)
const people = [
  { person: 'cp_dana', name: 'Dana Reyes', handle: 'dana', role: 'member', since },
  { person: 'cp_luca', name: 'Luca Moretti', handle: 'luca', role: 'member', since },
  { person: ME, name: 'Nick', handle: 'nick', role: 'admin', you: true, since },
  { person: null, agent: juno, role: 'member', since: at(1, 20, 50) },
]
// Each device in the group by its identity, as the phone's roster has them.
const who = { id_dana: { person: 'cp_dana' }, id_luca: { person: 'cp_luca' }, id_juno: { person: null, agent: juno } }
const names = { cp_dana: 'Dana Reyes', cp_luca: 'Luca Moretti', agt_juno: 'Juno', id_dana: 'Dana Reyes', id_luca: 'Luca Moretti', id_juno: 'Juno' }

const added = { id: 1, seq: 2, kind: 'added', by: ME, person: null, agent: juno, at: at(1, 20, 50) }
const lucaLine = { key: 's5', at: at(1, 21, 4), from: 'them', said: { t: 'text', words: 'Juno found a flat' }, by: 'id_luca' }
const lines = [
  { key: 's1', at: at(1, 20, 41), from: 'them', said: { t: 'text', words: 'Who is booking the flat?' }, by: 'id_dana' },
  { key: 'e1', at: added.at, from: 'talyvor', said: { t: 'member', event: added } },
  { key: 's3', at: at(1, 20, 52), from: 'me', said: { t: 'text', words: 'Juno, find us a flat in Alfama for three nights.' } },
  { key: 's4', at: at(1, 20, 58), from: 'them', said: { t: 'text', words: 'Lisbon Stay, 3 nights, €412.00.' }, by: 'id_juno' },
  lucaLine,
  // B68.46 — Dana's gift drop: the card is Lens's record of gd_dana, as the BFF gives it; without one it is these words.
  { key: 's6', at: at(1, 21, 10), from: 'them', said: { t: 'gift', drop: 'gd_dana', words: 'Gift drop: €30.00 in 3 shares' }, by: 'id_dana' },
]

const view = () => ({ group: GROUP, name: 'Lisbon trip', people, you: people[2], who, lines, unread: 0, names })

export async function sealName() {
  throw new Error('no sealing in the shots')
}
export const openName = async () => null

export function agentOfIdentity(identity) {
  try {
    const o = JSON.parse(new TextDecoder().decode(fromBase64url(identity)))
    if (!o || typeof o.agent !== 'string' || typeof o.name !== 'string') return null
    return { id: o.agent, name: o.name.slice(0, 80), label: 'AI agent', owner: typeof o.owner === 'string' ? o.owner : null, owner_name: typeof o.owner_name === 'string' ? o.owner_name.slice(0, 80) : '' }
  } catch {
    return null
  }
}

export const createGroup = async () => GROUP
export const addToGroup = async () => undefined
export const addMyAgent = async () => juno
export const removeFromGroup = async () => undefined
export const setGroupRole = async () => undefined
export const setWhoMayAsk = async () => undefined
export function whoMayAskWords(who, owner) {
  if (who === 'everyone') return 'Everyone here can ask it'
  if (who === 'owner') return `Only ${owner} can ask it`
  return 'Waiting for an admin'
}
export const openGroupChat = async () => view()
export const markGroupRead = async () => undefined
export const sendGroupWords = async (_client, _group, words) => ({ key: `s${Date.now()}`, at: new Date().toISOString(), from: 'me', said: { t: 'text', words } })

export const sendGroupGift = async (_client, _group, drop, words) => ({ key: `s${Date.now()}`, at: new Date().toISOString(), from: 'me', said: { t: 'gift', drop, words } })

export function memberWords(e, names, me) {
  const named = (id) => (id && id === me ? 'you' : (id && names[id]) || 'Someone')
  const subject = e.agent ? e.agent.name : named(e.person)
  const by = e.by ? named(e.by) : null
  const By = by === 'you' ? 'You' : by
  const Subject = subject === 'you' ? 'You' : subject
  switch (e.kind) {
    case 'added':
      if (e.agent) return `${By ?? 'Someone'} added ${subject}, an AI agent`
      return By && e.by !== e.person ? `${By} added ${subject}` : `${Subject} joined`
    case 'removed':
      return `${By ?? 'Someone'} removed ${subject}`
    case 'left':
      return `${Subject} left`
    case 'made_admin':
      return By ? `${By} made ${subject} an admin` : `${Subject} became an admin`
    case 'made_member':
      return `${Subject} ${subject === 'you' ? 'are' : 'is'} no longer an admin`
    default:
      return ''
  }
}

// The chat list's group: Luca's line waiting unread.
export const groupSummaries = async () => [{ group: GROUP, name: 'Lisbon trip', last: { ...lucaLine, name: 'Luca Moretti' }, unread: 1, agent: { id: juno.id, name: juno.name } }]
export const catchUpGroups = async () => undefined

export const INVITE_LINK = 'https://app.talyvor.com/join-chat#'
export const inviteLink = (token) => INVITE_LINK + token
export function inviteToken(link) {
  const at = link.indexOf('/join-chat#')
  const token = at < 0 ? '' : link.slice(at + '/join-chat#'.length)
  return /^[A-Za-z0-9_-]{16,128}$/.test(token) ? token : null
}
export const addAsker = async () => undefined
