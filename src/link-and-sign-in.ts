import type { BffClient, ChatDevice, ChatWebPairing, SignInAsk } from '@talyvor/bff-client'

import TalyvorMls, { Op } from '../modules/talyvor-mls'
import { thisChatDevice } from './chat-device'
import { biometricName, checkItsYou, fromBase64url, keyGoneText, toBase64url } from './keys'

// B68.59 — screen 9 (CHAT-DESIGN.md section 8): Link a computer, and Sign in with Talyvor, each opened from a scanned code.
// A scan only reads: the sheet shows the device, where and when it asked (Lens's, never made up) and waits. Only a press
// and Face ID (or a fingerprint) make this phone's chat device sign, and it signs exactly Lens's message for that one
// pairing (B68.55's ChatWebLinkMessage) or that one sign-in (B68.58's SignInApprovalMessage), in native/mls. A failed or
// cancelled check signs nothing and sends nothing; Not now sends nothing at all; Cancel on a sign-in tells the site no.

/** The code the web shows to be linked (suite B68.56's linkCodeText): the pairing id and the computer's key. */
const LINK_CODE = 'talyvor-chat-link-v1:'
/** The code the Sign in with Talyvor page shows (suite B68.89): the sign-in's request id. */
const SIGN_IN_CODE = 'talyvor-sign-in-v1:'
const LENS_ID = /^[A-Za-z0-9_-]{1,256}$/
const KEY = /^[A-Za-z0-9_-]{43}$/

/** What a computer's code holds. */
export type LinkCode = { pairingId: string; signatureKey: string }

const utf8 = (s: string) => toBase64url(new TextEncoder().encode(s))

function mls() {
  if (!TalyvorMls) throw new Error('Linking needs the Talyvor app on a phone.')
  return TalyvorMls
}

/** A scanned computer's code, or null when it is not one. */
export function readLinkCode(scanned: string): LinkCode | null {
  if (!scanned.startsWith(LINK_CODE)) return null
  try {
    const o = JSON.parse(new TextDecoder().decode(fromBase64url(scanned.slice(LINK_CODE.length)))) as Record<string, unknown>
    if (typeof o.p !== 'string' || typeof o.k !== 'string' || !LENS_ID.test(o.p) || !KEY.test(o.k)) return null
    return { pairingId: o.p, signatureKey: o.k }
  } catch {
    return null
  }
}

/** The text of a sign-in's code, as the Sign in with Talyvor page draws it. */
export const signInCodeText = (requestId: string) => SIGN_IN_CODE + requestId

/** A scanned sign-in's request id, or null when it is not one. */
export function readSignInCode(scanned: string): string | null {
  if (!scanned.startsWith(SIGN_IN_CODE)) return null
  const id = scanned.slice(SIGN_IN_CODE.length)
  return LENS_ID.test(id) ? id : null
}

export const expiredText = 'This code has expired. Show a new one on the computer, then scan again. Nothing changed.'
export const notTheComputerText = 'This code doesn’t match the computer that asked. Nothing was linked.'
export const signInExpiredText = 'This sign-in has expired. Go back to the site and start again. Nothing was shared.'

/** "Asked": when the device asked, as the sheet says it. */
export function askedWords(askedAt: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(askedAt)) / 60_000)
  if (Number.isNaN(minutes) || minutes < 1) return 'Just now'
  if (minutes === 1) return 'A minute ago'
  if (minutes < 60) return `${minutes} minutes ago`
  return new Date(askedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/** "Where": the address Lens saw the device ask from, or that it doesn't know. Never a place it didn't see. */
export const whereWords = (where: string) => where || 'Not known'

/** Reads the pairing a computer's code names. Sends nothing. The key Lens holds must be the one the code shows, so a
 * code passed on from another computer can't link that one. */
export async function openLink(client: BffClient, code: LinkCode): Promise<ChatWebPairing> {
  const pairing = await client.chatWebPairing(code.pairingId)
  if (pairing.pairing_id !== code.pairingId || pairing.signature_key !== code.signatureKey) throw new Error(notTheComputerText)
  if (pairing.status !== 'waiting') throw new Error(expiredText)
  return pairing
}

/** Reads the sign-in a site's code names. Sends nothing. */
export async function openSignIn(client: BffClient, requestId: string): Promise<SignInAsk> {
  const ask = await client.signInRequest(requestId)
  if (ask.request_id !== requestId) throw new Error(signInExpiredText)
  if (ask.status !== 'waiting') throw new Error(signInExpiredText)
  return ask
}

/** What the phone's key prompt says for each. */
export const linkReason = 'Link a computer to your chats'
export const signInReason = (site: string) => `Sign in to ${site}`

/** Face ID (or a fingerprint), then this phone's chat device, or why not. */
async function checkThenDevice(reason: string, nothing: string): Promise<string> {
  const id = await thisChatDevice()
  if (!id) throw new Error(`Turn on encrypted chats on this phone first. ${nothing}`)
  const check = await checkItsYou(reason)
  if (check === 'off') throw new Error(`Turn on Approve with ${biometricName} on this phone first. ${nothing}`)
  if (check === 'gone') throw new Error(keyGoneText)
  if (check !== 'ok') throw new Error(nothing)
  return id
}

/** Link with Face ID: this phone's chat device signs exactly this pairing and the computer's key from its code. */
export async function linkComputer(client: BffClient, code: LinkCode): Promise<ChatDevice> {
  const deviceId = await checkThenDevice(linkReason, 'Not linked. Nothing changed.')
  const [signature] = await mls().call(Op.linkWeb, [utf8(code.pairingId), code.signatureKey])
  const { device } = await client.approveChatWebPairing(code.pairingId, { device_id: deviceId, signature })
  return device
}

/** True when the phone can sign this sign-in: Lens tells it the address the browser goes back to. */
export const canSignIn = (ask: SignInAsk) => !!ask.redirect_uri && !!ask.gets.name

/** Sign in with Face ID: this phone's chat device signs exactly this request, its site and the address it goes back to. */
export async function signIn(client: BffClient, ask: SignInAsk): Promise<void> {
  if (!canSignIn(ask)) throw new Error('This sign-in can’t be signed on this phone yet. Nothing was shared.')
  const deviceId = await checkThenDevice(signInReason(ask.site), 'Not signed in. Nothing was shared.')
  const [signature] = await mls().call(Op.signIn, [utf8(ask.request_id), utf8(ask.client_id), utf8(ask.redirect_uri!)])
  await client.approveSignIn(ask.request_id, { device_id: deviceId, signature })
}

/** Cancel: the site is told no, and gets nothing. */
export const cancelSignIn = (client: BffClient, ask: SignInAsk) => client.refuseSignIn(ask.request_id)
