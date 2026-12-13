import type { BffClient, ChatCallJoin } from '@talyvor/bff-client'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { Platform } from 'react-native'

import TalyvorCalls, { type CallEvent, type TalyvorCallsNative } from '../modules/talyvor-calls'
import { answerCall, currentCall } from './call'
import { thisChatDevice } from './chat-device'
import { groupSummaries } from './group-chat'
import { personChatGroups } from './person-chat'
import { storedSessionClient } from './session'

// B68.51 — an incoming call rings on the phone's own call screen (modules/talyvor-calls: CallKit on an iPhone, the
// system's calling service on Android). Lens's ring (B68.49) carries the call's id and nothing else, so the native side
// reports it at once as "Talyvor"; here the app finds whose chat the call is in from the chats this phone holds, and names
// it from the person's contacts. Never from the push. Declining ends the call at Lens; a call nobody answers in 45
// seconds ends as missed; answering joins it and opens the call (B68.52).
// B68.83 — a call in a group rings named by the group's name as this phone holds it. Declining it, or letting it ring
// out, ends it for this phone alone: the group's other people may be in it.

/** How long an incoming call rings before it ends as missed. */
export const RING_MS = 45_000

/** A call answered on the phone's call screen: whose chat it is in (a person's, or a group's), and Lens's answer to the
 * join. */
export type AnsweredCall = { call: string; person: string | null; group: string | null; join: ChatCallJoin }

/** The chat a call is in: a person's, or a group's. */
type Whose = { person: string | null; group: string | null }

type Ring = { timer: ReturnType<typeof setTimeout>; person: Promise<Whose> }

export class CallRinger {
  private readonly ringing = new Map<string, Ring>()
  private answered: AnsweredCall | null = null
  private readonly onAnswer = new Set<(a: AnsweredCall) => void>()
  private queue: Promise<void> = Promise.resolve()
  private starts = 0
  private sub: { remove(): void } | null = null
  private idle = new Set<() => void>()

  constructor(
    private readonly native: TalyvorCallsNative,
    private readonly client: () => Promise<BffClient | null>,
    private readonly platform: string = Platform.OS,
  ) {}

  /** Listens to the phone's call screen and takes what happened while nothing listened. Answers the stop. */
  start(): () => void {
    if (this.starts++ === 0) this.sub = this.native.addListener('onCallEvent', () => void this.take())
    void this.take()
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      if (--this.starts === 0) {
        this.sub?.remove()
        this.sub = null
      }
    }
  }

  /** Takes the phone's events, one batch after another. */
  take(): Promise<void> {
    this.queue = this.queue
      .then(async () => {
        for (const e of await this.native.takeCallEvents()) this.on(e)
      })
      .catch(() => undefined)
    return this.queue
  }

  /** Calls ringing on this phone now. */
  get calls(): string[] {
    return [...this.ringing.keys()]
  }

  /** Resolves once no call rings here. */
  settled(): Promise<void> {
    return this.ringing.size ? new Promise((done) => this.idle.add(done)) : Promise.resolve()
  }

  /** Runs open with a call answered on the call screen, now if one waits, and with each one answered after. */
  answers(open: (a: AnsweredCall) => void): () => void {
    if (this.answered) {
      open(this.answered)
      this.answered = null
    }
    this.onAnswer.add(open)
    return () => void this.onAnswer.delete(open)
  }

  /** Gives Lens what this phone's calls ring on: the iPhone's VoIP token, or the Android phone's push token. */
  async register(): Promise<void> {
    const [client, device] = await Promise.all([this.client(), thisChatDevice()])
    if (!client || !device) return
    if (this.platform === 'ios') {
      const token = await this.native.voipToken()
      if (token) await client.setChatVoipToken(device, token)
    } else if (this.platform === 'android') {
      // A new message's push (Lens B68.26) stays off: the call's push is what this phone asks for here.
      const { data } = await Notifications.getDevicePushTokenAsync()
      await client.setChatDevicePush(device, 'android', String(data), true)
    }
  }

  private on(e: CallEvent) {
    if (e.type === 'token') return void this.register().catch(() => undefined)
    if (e.type === 'ring') {
      if (this.ringing.has(e.call)) return
      const person = this.whose(e.call)
      this.ringing.set(e.call, { timer: setTimeout(() => this.ringOut(e.call), RING_MS), person })
      void this.name(e.call, person)
      return
    }
    const ring = this.stop(e.call)
    if (e.type === 'answer') return void this.join(e.call, ring?.person ?? this.whose(e.call))
    // B68.52 — hung up on the phone's call screen while the call is on in the app: it ends there too.
    const on = currentCall()
    if (on?.call === e.call) void on.end()
    // Declined, or hung up on the call screen: the call ends for the caller too. A phone that couldn't ring it (in
    // another call) leaves it to ring on the person's other phones. A group's call goes on for the others.
    if (e.reason !== 'failed') void this.endPersonCall(e.call, ring?.person ?? this.whose(e.call))
  }

  private stop(call: string): Ring | undefined {
    const ring = this.ringing.get(call)
    if (!ring) return undefined
    clearTimeout(ring.timer)
    this.ringing.delete(call)
    if (!this.ringing.size) {
      for (const done of this.idle) done()
      this.idle.clear()
    }
    return ring
  }

  private ringOut(call: string) {
    const ring = this.stop(call)
    if (!ring) return
    void this.native.endCall(call, 'missed').catch(() => undefined)
    void this.endPersonCall(call, ring.person)
  }

  /** The chat the call is in: the one chat on this phone, a person's or a group's, whose calls at Lens include it. */
  private async whose(call: string): Promise<Whose> {
    const none = { person: null, group: null }
    const [client, device] = await Promise.all([this.client(), thisChatDevice()]).catch(() => [null, null] as const)
    if (!client || !device) return none
    const people = await personChatGroups().catch(() => [])
    const groups = await groupSummaries().catch(() => [])
    const chats: { chat: string; whose: Whose }[] = [
      ...people.map((c) => ({ chat: c.group, whose: { person: c.person, group: null } })),
      ...groups.map((g) => ({ chat: g.group, whose: { person: null, group: g.group } })),
    ]
    const found = await Promise.all(chats.map(async (c) => ((await client.chatGroupCalls(device, c.chat).catch(() => [])).some((x) => x.call_id === call) ? c.whose : null)))
    return found.find((c) => c != null) ?? none
  }

  /** Names the ringing call from the person's contacts, or by the group's name. A call whose chat this phone doesn't
   * hold rings as "Talyvor". */
  private async name(call: string, whose: Promise<Whose>) {
    try {
      const { person: id, group } = await whose
      if (group) {
        const name = (await groupSummaries()).find((g) => g.group === group)?.name
        if (name && this.ringing.has(call)) await this.native.nameCall(call, name)
        return
      }
      const client = id ? await this.client() : null
      if (!id || !client) return
      const p = ((await client.chatContacts()).contacts ?? []).find((c) => c.id === id)
      const name = p?.name || (p?.handle ? `@${p.handle}` : '')
      if (name && this.ringing.has(call)) await this.native.nameCall(call, name)
    } catch {
      // The call still rings, as "Talyvor".
    }
  }

  private async join(call: string, whose: Promise<Whose>) {
    try {
      const [client, device] = await Promise.all([this.client(), thisChatDevice()])
      if (!client || !device) throw new Error('signed out')
      const answered = { call, ...(await whose), join: await client.joinChatCall(device, call) }
      if (!this.onAnswer.size) this.answered = answered
      for (const open of this.onAnswer) open(answered)
    } catch {
      // Ended, rung out, or calls are off: the call screen closes.
      await this.native.endCall(call, 'ended').catch(() => undefined)
    }
  }

  /** Ends a person's call at Lens; a group's goes on for the others. */
  private async endPersonCall(call: string, whose: Promise<Whose>) {
    if ((await whose.catch(() => null))?.group) return
    await this.end(call)
  }

  private async end(call: string) {
    const [client, device] = await Promise.all([this.client(), thisChatDevice()]).catch(() => [null, null] as const)
    if (client && device) await client.endChatCall(device, call).catch(() => undefined)
  }
}

let ringer: CallRinger | null = null

/** The phone's one ringer, on the session it keeps; null where the app runs without the calls module. */
export function callRinger(): CallRinger | null {
  if (!TalyvorCalls) return null
  ringer ??= new CallRinger(TalyvorCalls, storedSessionClient)
  return ringer
}

/** Android: the task the calls module starts when a call rings with no screen open. It runs until the call is answered,
 * declined or rung out. */
export async function callRingTask(): Promise<void> {
  const r = callRinger()
  if (!r) return
  const stop = r.start()
  await r.take()
  await r.settled()
  stop()
}

/** While the app runs: listens to the phone's call screen, gives Lens what calls ring on once signed in, and opens a
 * call answered there on the call screen (B68.52) once the app is open. */
export function useCallRinging(signedIn: boolean, open: boolean) {
  useEffect(() => callRinger()?.start(), [])
  useEffect(() => {
    if (signedIn) callRinger()?.register().catch((err) => console.warn('calls: not registered', err))
  }, [signedIn])
  useEffect(() => {
    if (!open) return
    return callRinger()?.answers((a) => {
      if (!a.person && !a.group) return
      answerCall(storedSessionClient, a.person, a.join, a.group)
      router.push('/call')
    })
  }, [open])
}
