// B68.30 — a person's chat in pocket-shots' web export (metro.config.js swaps it in for src/person-chat.ts): the chat's
// encryption runs only in the phone's own module, which the web has not, so the shots draw these sample lines. Only
// against the shots' BFF.
if (process.env.EXPO_PUBLIC_BFF_URL !== 'https://bff.pocket-shots.invalid') throw new Error('the pocket-shots person chat loads only against the shots BFF')

const at = (daysAgo, h, m) => {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}
const PLAN_LIVE = 'k7m2PlanSharedLiveTokenSample0q4'
const PLAN_OFF = 'OffPlanSharedOffTokenSample00000'
const media = { id: 'cmed_sample', token: 'sample', key: 'A'.repeat(43), bytes: 182_400 }

const lines = [
  { key: 's1', at: at(1, 18, 5), from: 'them', said: { t: 'text', words: 'Dinner came to $240.00. Can you send me your half?' } },
  { key: 's2', at: at(1, 18, 12), from: 'me', said: { t: 'text', words: 'On it. Here is the receipt.' } },
  { key: 's3', at: at(1, 18, 13), from: 'me', said: { t: 'file', media, name: 'Dinner receipt.pdf', type: 'application/pdf' } },
  { key: 'd1', at: at(0, 8, 2), from: 'talyvor', said: { t: 'device', added: 1 } },
  { key: 's4', at: at(0, 8, 12), from: 'them', said: { t: 'voice', media, ms: 14_000 } },
  // B68.31 — a payment, drawn from the shots BFF's statement line for ent_dana, and a request.
  { key: 's5', at: at(0, 8, 20), from: 'me', said: { t: 'paid', entry: 'ent_dana', words: '' } },
  { key: 's6', at: at(0, 8, 24), from: 'me', said: { t: 'ask', id: 'a_taxi', amount_minor: 1_800, currency: 'USD', note: 'Half of $36.00' } },
  // B69.38 — a plan I shared, drawn from the shots BFF's public read of its link, and one of Dana's whose link is off.
  { key: 's7', at: at(0, 9, 46), from: 'me', said: { t: 'plan', token: PLAN_LIVE, words: '' } },
  { key: 's8', at: at(0, 9, 48), from: 'them', said: { t: 'plan', token: PLAN_OFF, words: '' } },
]

export const MEDIA_MAX_BYTES = 100 << 20
export const chatsOnThisPhone = () => true
export const chatDeviceOn = async () => true
export const openPersonChat = async () => ({ lines, unread: 0 })
export const markPersonChatRead = async () => undefined
// B68.34 — the chat list's people: Luca's voice note waiting unread, and Dana's chat ending in the payment I sent her.
export const personChatSummaries = async () => ({
  cp_luca: { last: { key: 's4', at: at(0, 8, 12), from: 'them', said: { t: 'voice', media, ms: 14_000 } }, unread: 1 },
  cp_dana: { last: { key: 's5', at: at(1, 18, 20), from: 'me', said: { t: 'paid', entry: 'ent_dana', words: '' } }, unread: 0 },
})
export const catchUpPersonChats = async () => undefined
// B68.52 — Dana's chat, by its group, for a call in it.
export const personChatGroups = async () => [{ person: 'cp_dana', group: 'g_dana' }]
export const sendWords = async (_client, _person, words) => ({ key: `s${Date.now()}`, at: new Date().toISOString(), from: 'me', said: { t: 'text', words } })
const mine = (said) => ({ key: `s${Date.now()}`, at: new Date().toISOString(), from: 'me', said })
export const ASK_MAX_MINOR = 999_999_999
export const sendPaid = async (_client, _person, entry, ask) => mine({ t: 'paid', entry, ...(ask ? { ask } : {}), words: '' })
export const sendAsk = async (_client, _person, amount_minor, currency, note) => mine({ t: 'ask', id: `a${Date.now()}`, amount_minor, currency, note })
export const sendDecline = async (_client, _person, ask) => mine({ t: 'decline', ask })
export const sendMedia = async () => {
  throw new Error('Not sent. Check your connection and try again.')
}
export const mediaFile = async () => {
  throw new Error('no media in the shots')
}
// B69.38 — sharing a plan with a person, and the plan links this phone read live before (Dana's, since switched off).
export const sendPlan = async (_client, _person, token) => mine({ t: 'plan', token, words: '' })
export const plansSeen = async () => new Set([PLAN_LIVE, PLAN_OFF])
export const markPlansSeen = async () => undefined
