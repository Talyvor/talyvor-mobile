import { BffError, refusalText, type BffClient, type CryptoSend, type CryptoSendChallenge, type CryptoSendQuote, type CryptoSendRequest, type DeviceAssertion, type DeviceKey, type GiftDropDraft, type KeyEnrolment, type OutsidePaymentRequest, type PersonPaymentRequest, type RoomPotAdd, type AgentSchedule, type ScheduleChallenge, type ScheduleEdit, type ScheduleRequest, scheduleEditLoosens, type SecondApproverLine, type SpendPermission, type SpendPermissionTerms, type WalletMove } from '@talyvor/bff-client'
import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

import TalyvorKeys from '../modules/talyvor-keys'

// B40.13 — this phone's approval key (modules/talyvor-keys), registered with Lens through the BFF (B40.4). Lens checks
// the key's signature over deviceMessage(challenge); the attestation is bound to the challenge and the public key.

const ALIAS = 'approval'
const DEVICE = 'talyvor.device-key'
const DEVICE_WORKSPACE = 'talyvor.device-workspace'
const DEVICE_WORKSPACE_NAME = 'talyvor.device-workspace-name'
/** B61.27 — the Lens id of this phone's key as the person's sign-in key, which unlocks the app with Face ID. */
const SIGNIN_KEY = 'talyvor.signin-key'
/** B61.27 — set while Face ID unlocking is turned off in Settings: the key stays, the lock asks for the passcode. */
const SIGNIN_OFF = 'talyvor.signin-off'

export const biometricName = Platform.OS === 'ios' ? 'Face ID' : 'your fingerprint'

/** The platform this phone's key registers as: B57.130's web test key says `test`. */
const keyPlatform = TalyvorKeys?.platform ?? Platform.OS

/** The name this phone's key is registered with. */
export const phoneName = Platform.OS === 'ios' ? 'iPhone' : 'Android phone'

// B55.4 — a key waiting for the web to let it in is asked about every 3 seconds, for 10 minutes.
const POLL_MS = 3000
const WAIT_MS = 10 * 60_000
/** How long This phone waits for the web to let it in, as the waiting sheet says it. */
export const waitMinutes = WAIT_MS / 60_000

/** What the key signs for a Lens challenge: Lens's devicekey.Message. */
export const deviceMessage = (challenge: string) => `talyvor-device-v1:${challenge}`

const utf8 = (s: string) => new TextEncoder().encode(s)

const sha256 = async (b: Uint8Array<ArrayBuffer>) => new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, b))

export function toBase64url(b: Uint8Array): string {
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

/** A phone with secure key hardware and a face or fingerprint enrolled. */
export const keysAvailable = () => TalyvorKeys?.isAvailable() ?? false

/** The Lens id of this phone's registered key, or null when approving on this phone is off. */
export const thisPhoneDevice = () => SecureStore.getItemAsync(DEVICE)

/** The workspace's name, or '' while it has none (Lens names it by its id until then) or it cannot be read: the name only
 * words the card, so it never stops a key. */
export const workspaceName = (client: BffClient) => client.workspaceName().then((w) => (w.name === w.id ? '' : w.name), () => '')

/** This phone's key as the signed-in workspace sees it, or null when the phone holds none. Lens takes a key only from the
 * workspace it was made in, so `here` is false for another's; `owner` names that one, '' when the phone never learnt it. */
export async function phoneKey(client: BffClient): Promise<{ id: string; here: boolean; owner: string } | null> {
  const id = await thisPhoneDevice()
  if (!id) return null
  const [{ workspace_id }, made, owner] = await Promise.all([client.me(), SecureStore.getItemAsync(DEVICE_WORKSPACE), SecureStore.getItemAsync(DEVICE_WORKSPACE_NAME)])
  return { id, here: made === workspace_id, owner: owner ?? '' }
}

/** Makes this phone's key, has the person confirm with their biometric, and registers it with Lens. A key another
 * workspace holds is replaced: the phone's hardware holds one. B55.4: in a workspace that already has a key, Lens keeps it
 * waiting and answers its enrolment instead; the key stays in the chip for waitForTheWeb. */
export async function turnOnPhoneApprovals(client: BffClient): Promise<DeviceKey | { enrolment: Pick<KeyEnrolment, 'id' | 'code' | 'expires_at'> }> {
  if (!TalyvorKeys) throw new Error('This phone cannot hold an approval key.')
  const [{ workspace_id }, workspace] = await Promise.all([client.me(), workspaceName(client)])
  const { challenge } = await client.deviceChallenge()
  const message = utf8(deviceMessage(challenge))
  try {
    // Android writes its attestation's challenge when it makes the key, before there is a public key to bind.
    const publicKey = await TalyvorKeys.createKey(ALIAS, toBase64url(await sha256(message)))
    const spki = fromBase64url(publicKey)
    const bound = new Uint8Array(message.length + spki.length)
    bound.set(message)
    bound.set(spki, message.length)
    const attestation = await TalyvorKeys.attest(ALIAS, toBase64url(await sha256(bound)))
    const signature = await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), `Approve on this phone with ${biometricName}`)
    const device = await client.registerDevice({ platform: keyPlatform, name: phoneName, public_key: publicKey, challenge, signature, attestation })
    if ('enrolment' in device) return device
    await keepThisPhone(device.id, workspace_id, workspace)
    return device
  } catch (err) {
    // Making the key deleted any key before it, so a failed move leaves the phone with none.
    await forgetThisPhone()
    throw err
  }
}

/** B61.27 — "Turn on Face ID": one key in the phone's hardware, made over one challenge, kept by Lens as the account's
 * approval key and as the person's sign-in key (suite B61.25, Lens B61.24). Lens asks for the passcode as proof once one is
 * set, so the person's passcode comes with it. The sign-in key is kept first: a wrong passcode leaves nothing made. */
export async function turnOnFaceID(client: BffClient, passcode: string): Promise<void> {
  if (!TalyvorKeys) throw new Error('This phone cannot hold a key.')
  const [{ workspace_id }, workspace] = await Promise.all([client.me(), workspaceName(client)])
  const { challenge } = await client.keyRegisterChallenge()
  const message = utf8(deviceMessage(challenge))
  try {
    const publicKey = await TalyvorKeys.createKey(ALIAS, toBase64url(await sha256(message)))
    const spki = fromBase64url(publicKey)
    const bound = new Uint8Array(message.length + spki.length)
    bound.set(message)
    bound.set(spki, message.length)
    const attestation = await TalyvorKeys.attest(ALIAS, toBase64url(await sha256(bound)))
    const signature = await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), `Turn on ${biometricName}`)
    const made = { platform: keyPlatform, public_key: publicKey, challenge, signature, attestation }
    const key = await client.registerSignInKey(phoneName, made, passcode)
    await SecureStore.setItemAsync(SIGNIN_KEY, key.id)
    await SecureStore.deleteItemAsync(SIGNIN_OFF)
    const device = await client.registerDevice({ ...made, name: phoneName })
    // An account that has a key already keeps this one waiting for the web: it unlocks the app, and approves once let in.
    if (!('enrolment' in device)) await keepThisPhone(device.id, workspace_id, workspace)
  } catch (err) {
    await forgetThisPhone()
    throw err
  }
}

/** B61.27 — whether the lock offers Face ID: this phone holds a sign-in key, and Settings has not turned it off. */
export async function faceIDUnlocks(): Promise<boolean> {
  if (!TalyvorKeys) return false
  const [id, off] = await Promise.all([SecureStore.getItemAsync(SIGNIN_KEY), SecureStore.getItemAsync(SIGNIN_OFF)])
  return !!id && !off
}

/** B61.27 — whether this phone holds a sign-in key at all, on or off. */
export const hasSignInKey = async () => !!(await SecureStore.getItemAsync(SIGNIN_KEY))

/** B61.27 — Settings, Security: Face ID unlocking on or off. Off keeps the key, so on again asks for nothing. */
export async function setFaceIDUnlocks(on: boolean): Promise<void> {
  if (on) await SecureStore.deleteItemAsync(SIGNIN_OFF)
  else await SecureStore.setItemAsync(SIGNIN_OFF, '1')
}

/** B61.27 — opens the BFF's lock with the sign-in key: a fresh challenge for this person, signed after Face ID. A key
 * Lens no longer takes, or one the phone lost, is forgotten, so the lock asks for the passcode from then on. */
export async function unlockWithFaceID(client: BffClient): Promise<void> {
  const id = await SecureStore.getItemAsync(SIGNIN_KEY)
  if (!TalyvorKeys || !id) throw new Error(`${biometricName} is not on for this phone.`)
  const { challenge } = await client.unlockChallenge()
  try {
    await client.unlock({ device_id: id, challenge, signature: await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), 'Unlock Talyvor') })
  } catch (err) {
    if (keyGone(err) || (err instanceof BffError && (err.code === 'no_key' || err.code === 'key_refused'))) await SecureStore.deleteItemAsync(SIGNIN_KEY)
    throw err
  }
}

/** B61.109 — "Forgot your passcode?": the sign-in key's answer to a fresh unlock challenge, after Face ID, for the BFF
 * to set a new passcode with the number's check (suite B61.108). Nothing is opened by it alone. */
export async function faceIDAnswer(client: BffClient): Promise<DeviceAssertion> {
  const id = await SecureStore.getItemAsync(SIGNIN_KEY)
  if (!TalyvorKeys || !id) throw new Error(`${biometricName} is not on for this phone.`)
  const { challenge } = await client.unlockChallenge()
  return { device_id: id, challenge, signature: await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), 'Set a new passcode') }
}

/** A Lens time in milliseconds: Go writes up to nine digits of a second, more than every phone's Date reads. */
const at = (t: string) => Date.parse(t.replace(/(\.\d{3})\d+/, '$1'))

async function keepThisPhone(id: string, workspaceId: string, workspace: string): Promise<void> {
  await SecureStore.setItemAsync(DEVICE, id)
  await SecureStore.setItemAsync(DEVICE_WORKSPACE, workspaceId)
  await SecureStore.setItemAsync(DEVICE_WORKSPACE_NAME, workspace)
}

/** B55.4 — asks Lens about this phone's waiting key every 3 seconds for 10 minutes. Let in, the phone keeps the id Lens
 * gave the key and answers it; turned away, expired or out of time, the key is deleted from the chip and it answers null.
 * Once `live` is false it stops and answers null, leaving the key for Turn on to replace. */
export async function waitForTheWeb(client: BffClient, enrolment: Pick<KeyEnrolment, 'id'>, live: () => boolean = () => true): Promise<DeviceKey | null> {
  const until = Date.now() + WAIT_MS
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    if (!live()) return null
    // A read that fails is asked again; one Lens no longer has was never let in.
    const e = await client.enrolment(enrolment.id).catch((err) => (err instanceof BffError && err.status === 404 ? null : undefined))
    if (e === undefined || e?.status === 'waiting') continue
    if (e?.status !== 'approved') break
    try {
      // Lens names the key it let in only in the workspace's list: the one this phone's kind made since it began waiting.
      const [{ workspace_id }, workspace, { devices }] = await Promise.all([client.me(), workspaceName(client), client.devices()])
      const ours = (devices ?? []).filter((d) => !d.revoked_at && d.platform === keyPlatform && d.name === phoneName && at(d.created_at) >= at(e.created_at))
      if (ours.length !== 1) throw new Error('the web let a key in, but this phone could not tell it was its own. Turn on again.')
      await keepThisPhone(ours[0].id, workspace_id, workspace)
      return ours[0]
    } catch (err) {
      await forgetThisPhone()
      throw err
    }
  }
  await forgetThisPhone()
  return null
}

/** B55.17 — turns approving on this phone off: Lens revokes the key first, and only then does it leave the phone, so Lens
 * never lists a key nothing holds. A refusal keeps the key: Lens never revokes the workspace's last key. */
export async function turnOffPhoneApprovals(client: BffClient): Promise<void> {
  const id = await thisPhoneDevice()
  if (!id) return
  await client.revokeDevice(id)
  await forgetThisPhone()
}

/** What the person is told when Lens refuses to revoke the phone's key. */
export function turnOffRefusal(err: unknown): string {
  if (err instanceof BffError && err.status === 409 && /last key/i.test(err.sentence))
    return 'This phone’s key is your last key. With none, nobody could approve, so add a passkey on the web first.'
  return refusalText(err)
}

/** This phone's signature over a Lens approval or mandate challenge, after the biometric check; `reason` is shown in it.
 * Only for the workspace the key was made in, since Lens refuses it for any other. */
export async function signWithThisPhone(client: BffClient, challenge: string, reason: string): Promise<DeviceAssertion> {
  const key = await phoneKey(client)
  if (!TalyvorKeys || !key) throw new Error(`Approving with ${biometricName} is not on for this phone.`)
  if (!key.here) throw new Error(`approving with ${biometricName} is off for this workspace.`)
  return { device_id: key.id, challenge, signature: await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), reason) }
}

/** This phone's signature over a payment request's approval statement: Lens's challenge is its SHA-256, so the key signs
 * exactly the statement the screen checked, whatever challenge came with it. */
export async function signStatement(client: BffClient, statement: string, reason: string): Promise<DeviceAssertion> {
  return signWithThisPhone(client, toBase64url(await sha256(utf8(statement))), reason)
}

/** B55.5 — resumes one agent, or every agent when `id` is null, signed with this phone's key when it is on: Lens refuses
 * an unsigned resume once the workspace has any passkey or phone key. A cancelled check sends nothing. Answers null once
 * resumed, or why nothing changed; `onWeb` when Lens wanted a signature this phone could not give. Lens's own sentence is
 * never shown. */
export async function resumeWithThisPhone(client: BffClient, id: string | null, reason: string, onWeb: string): Promise<string | null> {
  const device = (await phoneKey(client))?.here
  try {
    const assertion = device ? await signWithThisPhone(client, (await (id ? client.resumeChallenge(id) : client.resumeAllChallenge())).challenge, reason) : undefined
    await (id ? client.resume(id, assertion) : client.resumeAll(assertion))
    return null
  } catch (err) {
    if (!device && err instanceof BffError && err.status === 403) return onWeb
    return err instanceof BffError && err.status === 401 ? 'Nothing changed. Sign in again, then try again.' : 'Nothing changed. You can try again.'
  }
}

/** At sign-in: the key goes only when the workspace it was made in lists it revoked, or no longer lists it, so Turn on
 * shows. Another workspace's key stays, since it may be the only one that workspace can approve with; so does a failed
 * check. */
export async function recheckPhoneKey(client: BffClient): Promise<void> {
  const id = await thisPhoneDevice()
  if (!id) return
  const [{ workspace_id }, { devices }, owner] = await Promise.all([client.me(), client.devices(), SecureStore.getItemAsync(DEVICE_WORKSPACE)])
  if (owner && owner !== workspace_id) return
  const listed = (devices ?? []).find((d) => d.id === id)
  if (listed && !listed.revoked_at) {
    await SecureStore.setItemAsync(DEVICE_WORKSPACE, workspace_id)
    return SecureStore.setItemAsync(DEVICE_WORKSPACE_NAME, await workspaceName(client))
  }
  // A key turned on before its workspace was stored, and not in this list, may be another workspace's: it stays, and the
  // card reads it as another workspace's.
  if (owner || listed) await forgetThisPhone()
}

/** B54.36 — a payment from this phone, signed: Lens's challenge names exactly this payment, idempotency key included, and
 * the key signs it after the biometric check. null when approving on this phone is off for this workspace; a failed or
 * cancelled check rejects, with ERR_TALYVOR_KEY when the key no longer works (keyGone). */
export async function signPayment(client: BffClient, payment: OutsidePaymentRequest, reason: string): Promise<DeviceAssertion | null> {
  const key = await phoneKey(client)
  if (!TalyvorKeys || !key?.here) return null
  const { challenge } = await client.paymentChallenge(payment)
  return { device_id: key.id, challenge, signature: await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), reason) }
}

/** B61.34 — a payment to a person from this phone, signed the same way over Lens's challenge naming exactly this payment
 * (Lens B61.32), idempotency key included. null when approving on this phone is off for this workspace. */
export async function signPersonPayment(client: BffClient, payment: PersonPaymentRequest, reason: string): Promise<DeviceAssertion | null> {
  const key = await phoneKey(client)
  if (!TalyvorKeys || !key?.here) return null
  const { challenge } = await client.personPaymentChallenge(payment)
  return { device_id: key.id, challenge, signature: await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), reason) }
}

/** B68.44 — an add to a group's pot from this phone: signed exactly as signPersonPayment signs a payment to a person, over
 * Lens's challenge for this add (Lens B68.41 asks pay-a-person's challenge over the same fields, the pot's owner its
 * recipient). null when approving on this phone is off for this workspace. */
export async function signPotAdd(client: BffClient, roomId: string, add: RoomPotAdd, reason: string): Promise<DeviceAssertion | null> {
  const key = await phoneKey(client)
  if (!TalyvorKeys || !key?.here) return null
  const { challenge } = await client.roomPotAddChallenge(roomId, add)
  return { device_id: key.id, challenge, signature: await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), reason) }
}

/** B68.46 — a gift drop from this phone: signed once, as signPersonPayment signs, over exactly the challenge Lens gives for
 * this drop (B68.42: the group, the total, the currency, the shares and the expiry, with the account, the note and the
 * key). null when approving on this phone is off for this workspace. */
export async function signGiftDrop(client: BffClient, group: string, draft: GiftDropDraft, reason: string): Promise<DeviceAssertion | null> {
  const key = await phoneKey(client)
  if (!TalyvorKeys || !key?.here) return null
  const { challenge } = await client.giftDropChallenge(group, draft)
  return { device_id: key.id, challenge, signature: await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), reason) }
}

/** B59.50 — the second approver's line set from this phone, signed the same way over Lens's challenge naming exactly
 * this line (Lens B28.315); an empty line clears it. Unsigned when approving on this phone is off for this workspace, so
 * Lens decides: it refuses (403) once the workspace has a passkey or phone key. */
export async function setSecondApproverSigned(client: BffClient, line: SecondApproverLine, reason: string): Promise<SecondApproverLine> {
  const { challenge } = await client.secondApproverChallenge(line)
  const key = await phoneKey(client)
  const assertion = TalyvorKeys && key?.here ? { device_id: key.id, challenge, signature: await TalyvorKeys.sign(ALIAS, deviceMessage(challenge), reason) } : undefined
  return client.setSecondApprover(line, assertion)
}

/** B28.481 — this phone's signature over a schedule's challenge (Lens B28.477), after Face ID or a fingerprint; undefined
 * while approving on this phone is off for this workspace, so Lens decides: it takes the change only while the workspace
 * has no key at all, and scheduleRefusal says where to sign it otherwise. */
async function scheduleAssertion(client: BffClient, ask: () => Promise<ScheduleChallenge>, reason: string): Promise<DeviceAssertion | undefined> {
  const key = await phoneKey(client)
  if (!TalyvorKeys || !key?.here) return undefined
  return signWithThisPhone(client, (await ask()).challenge, reason)
}

/** B28.481 — a new schedule from this phone, signed over the challenge for exactly this schedule. */
export async function createScheduleSigned(client: BffClient, agentId: string, body: ScheduleRequest, reason: string): Promise<AgentSchedule> {
  return client.schedule(agentId, body, await scheduleAssertion(client, () => client.scheduleChallenge(agentId, body), reason))
}

/** B28.481 — an edit that lets the schedule pay more is signed over the challenge naming exactly that edit; one that only
 * tightens it is saved at once. Should Lens judge an edit looser than the phone did, its refusal is answered by signing,
 * so the owner is asked once either way. */
export async function editScheduleSigned(client: BffClient, sc: AgentSchedule, edit: ScheduleEdit, reason: string): Promise<AgentSchedule> {
  const signed = async () => client.editSchedule(sc.id, edit, await scheduleAssertion(client, () => client.editScheduleChallenge(sc.id, edit), reason))
  if (scheduleEditLoosens(sc, edit)) return signed()
  try {
    return await client.editSchedule(sc.id, edit)
  } catch (err) {
    if (err instanceof BffError && err.status === 403 && (await phoneKey(client))?.here) return signed()
    throw err
  }
}

/** B28.481 — a paused schedule resumed from this phone, signed as a paused agent's resume is; pausing is never signed. */
export async function resumeScheduleSigned(client: BffClient, sid: string, reason: string): Promise<AgentSchedule> {
  return client.resumeSchedule(sid, await scheduleAssertion(client, () => client.resumeScheduleChallenge(sid), reason))
}

/** B28.481 — why creating, changing or resuming a schedule did nothing: Lens's 403 for one sent unsigned to a workspace
 * with a key says where to sign it, a key that no longer works says so, a cancelled check is nothing changed, and the
 * rest is Lens's refusal. */
export function scheduleRefusal(err: unknown): string {
  if (keyGone(err)) return keyGoneText
  if (err instanceof BffError && err.status === 403) return `Sign this change on the web with your passkey, or turn on Approve with ${biometricName} on this phone. Nothing changed.`
  if (err instanceof BffError) return refusalText(err)
  return 'Cancelled. Nothing changed.'
}

/** B48.20 — a cash-out or convert of an agent's wallet, confirmed from this phone: signed over Lens's challenge for exactly
 * this move (Lens B48.42) after Face ID or a fingerprint. Unsigned only while the workspace has no key to sign it with,
 * so Lens decides; one only a passkey can sign is refused here, before anything moves. */
export async function confirmWalletMove(client: BffClient, agentId: string, move: WalletMove, reason: string): Promise<WalletMove> {
  if (move.route !== 'cash_out' && move.route !== 'convert') return client.walletMoveConfirm(agentId, move.id)
  const { challenge, allow_credentials } = await client.walletMoveChallenge(agentId, move.id)
  const key = await phoneKey(client)
  if (TalyvorKeys && key?.here) return client.walletMoveConfirm(agentId, move.id, await signWithThisPhone(client, challenge, reason))
  if ((allow_credentials ?? []).length > 0) throw new Error(`Confirm this on the web with your passkey, or turn on Approve with ${biometricName} on this phone.`)
  return client.walletMoveConfirm(agentId, move.id)
}

/** B48.51 — this phone's signature over a crypto send's challenge (Lens B48.49), after Face ID or a fingerprint. A send
 * always asks the key: with none here, the owner is told where they can sign it, and nothing goes. */
async function signCryptoChallenge(client: BffClient, c: CryptoSendChallenge, reason: string): Promise<DeviceAssertion> {
  const key = await phoneKey(client)
  if (!TalyvorKeys || !key?.here) {
    throw new Error(
      (c.allow_credentials ?? []).length > 0
        ? `Sign this on the web with your passkey, or turn on Approve with ${biometricName} on this phone.`
        : `Turn on Approve with ${biometricName} on this phone first.`,
    )
  }
  try {
    return await signWithThisPhone(client, c.challenge, reason)
  } catch (err) {
    if (keyGone(err)) throw err
    throw new Error('Cancelled. Nothing was sent.')
  }
}

/** B48.51 — the owner's own send from an agent's crypto wallet, signed by this phone over Lens's challenge for exactly it:
 * the agent, `key`, the amount and the address `to` resolved to. When the challenge's quote names another address or
 * amount than the one the owner reviewed (a name.eth or a saved name pointed elsewhere since), nothing is signed. */
export async function sendCryptoSigned(client: BffClient, agentId: string, req: CryptoSendRequest, key: string, reviewed: CryptoSendQuote, reason: string): Promise<CryptoSend> {
  const c = await client.cryptoSendChallenge(agentId, req, key)
  if (c.quote && (c.quote.to.toLowerCase() !== reviewed.to.toLowerCase() || c.quote.amount_minor !== reviewed.amount_minor || c.quote.network !== reviewed.network)) {
    throw new Error(`${req.to} now goes to ${c.quote.to}, not the address you reviewed. Nothing was sent: review it again.`)
  }
  return client.cryptoSend(agentId, req, key, await signCryptoChallenge(client, c, reason))
}

/** B48.51 — the owner's yes to an agent's send to a new address, or the test amount sent there first, signed by this
 * phone over Lens's challenge for exactly that answer. */
export async function approveCryptoSendSigned(client: BffClient, agentId: string, s: CryptoSend, testAmountMinor: number | undefined, reason: string): Promise<CryptoSend> {
  const c = await client.approveCryptoSendChallenge(agentId, s.id, testAmountMinor)
  return client.approveCryptoSend(agentId, s.id, testAmountMinor, await signCryptoChallenge(client, c, reason))
}

/** B48.20 — an agent's new limits, or Freeze (no tokens), signed by this phone when its key owns the agent's account
 * (Lens B48.3): Lens prepares the permission's canonical JSON, the key signs its challenge after the biometric check, and
 * Lens keeps exactly that. An account a passkey owns is changed on the web. */
export async function signSpendPermission(client: BffClient, agentId: string, agentName: string, terms: SpendPermissionTerms, reason: string): Promise<SpendPermission> {
  const [{ owners }, key] = await Promise.all([client.smartAccount(agentId), phoneKey(client)])
  const person = (owners ?? []).find((o) => o.role === 'person')
  if (!person?.device_id || !key?.here || person.device_id !== key.id) {
    throw new Error(
      person?.credential_id
        ? `The passkey that owns ${agentName}’s wallet signs its limits. Change them on the web.`
        : person?.device_id
          ? `Another phone owns ${agentName}’s wallet and signs its limits. Change them on that phone.`
          : `${agentName}’s wallet has no key to sign its limits.`,
    )
  }
  const { canonical } = await client.prepareSpendPermission(agentId, terms)
  if (!namesTerms(canonical, agentId, terms)) throw new Error('What this phone was asked to sign is not the limits you set, so nothing was signed.')
  // The challenge is the phone's own, over exactly the JSON it checked: Lens's is the same hash (economy.MandateChallenge).
  const challenge = toBase64url(await sha256(utf8(canonical)))
  return client.setSpendPermission(agentId, canonical, await signWithThisPhone(client, challenge, reason))
}

/** Whether Lens's canonical JSON for a spend permission is this agent's and names exactly `terms`: the same tokens and
 * limits, the same addresses allowed and blocked (Lens writes them checksummed, sorted and once each) and the same end,
 * to the second. */
function namesTerms(canonical: string, agentId: string, terms: SpendPermissionTerms): boolean {
  let t: { agent_id?: unknown; permission?: { tokens?: unknown; allowed?: unknown; blocked?: unknown; expires?: unknown } }
  try {
    t = JSON.parse(canonical)
  } catch {
    return false
  }
  const p = t.permission
  if (t.agent_id !== agentId || !p || !Array.isArray(p.tokens) || typeof p.expires !== 'string') return false
  const limit = (l: { token?: unknown; allowance?: unknown; period?: unknown; per_payment?: unknown }) =>
    `${String(l.token).toLowerCase()}|${String(l.allowance)}|${String(l.period)}|${String(l.per_payment)}`
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])
  const set = (xs: unknown) => (Array.isArray(xs) ? [...new Set(xs.map((x) => String(x).trim().toLowerCase()))].sort() : [])
  const second = (iso: string) => Math.floor(Date.parse(iso) / 1000)
  return (
    same((p.tokens as object[]).map(limit).sort(), (terms.tokens ?? []).map(limit).sort()) &&
    same(set(p.allowed), set(terms.allowed)) &&
    same(set(p.blocked), set(terms.blocked)) &&
    !Number.isNaN(second(p.expires)) &&
    second(p.expires) === second(terms.expires)
  )
}

/** B59.34 — Face ID or a fingerprint before the phone shows a card's details. The approval key signs a fresh message that
 * never leaves the phone, under a prefix Lens never takes (deviceMessage's is talyvor-device-v1), so the signature can
 * approve nothing. 'off' when the phone holds no key, 'gone' when keyGone, 'cancelled' when the check failed. */
export async function checkItsYou(reason: string): Promise<'ok' | 'off' | 'gone' | 'cancelled'> {
  if (!TalyvorKeys || !(await thisPhoneDevice())) return 'off'
  try {
    await TalyvorKeys.sign(ALIAS, `talyvor-phone-check-v1:${Crypto.randomUUID()}`, reason)
    return 'ok'
  } catch (err) {
    return keyGone(err) ? 'gone' : 'cancelled'
  }
}

/** The key is gone from the phone's hardware, or a new face or fingerprint made it unusable: only Turn on again helps. */
export const keyGone = (err: unknown) => (err as { code?: string } | null)?.code === 'ERR_TALYVOR_KEY'

/** What the person is told when keyGone: where to turn approving on again. */
export const keyGoneText = `${Platform.OS === 'ios' ? 'Face ID' : 'Your fingerprint'} changed on this phone, so its key no longer works. Turn approving on again in Approvals, then try again.`

/** Deletes the key from the phone's hardware, so nothing on this phone can sign again. */
export async function forgetThisPhone(): Promise<void> {
  await SecureStore.deleteItemAsync(DEVICE)
  await SecureStore.deleteItemAsync(DEVICE_WORKSPACE)
  await SecureStore.deleteItemAsync(DEVICE_WORKSPACE_NAME)
  // B61.27 — the sign-in key is the same key in the chip, so it goes with it.
  await SecureStore.deleteItemAsync(SIGNIN_KEY)
  await TalyvorKeys?.deleteKey(ALIAS)
}
