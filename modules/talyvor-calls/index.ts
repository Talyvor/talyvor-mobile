import { requireOptionalNativeModule, type EventSubscription } from 'expo'

/**
 * B68.51 — TalyvorCalls: incoming calls on the phone's own call screen. On an iPhone every VoIP push is reported to
 * CallKit at once, before anything else is read; on Android a call's push is handed to the system's calling service
 * (Telecom, a self-managed ConnectionService) with a full-screen incoming call. Either way the call rings as "Talyvor":
 * the push carries the call's id and nothing else, and the app names the call from the phone's own chats (call-ring.ts).
 */

/** Why a call stopped ringing here: declined on the call screen, hung up once answered, the phone could not ring it (a
 * call already in progress), or it rang out unanswered. */
export type CallEndReason = 'declined' | 'ended' | 'failed' | 'missed'

/** What happened on the phone's call screen, in order. `token`: the iPhone's VoIP token changed. */
export type CallEvent =
  | { type: 'ring'; call: string }
  | { type: 'answer'; call: string }
  | { type: 'end'; call: string; reason: CallEndReason }
  | { type: 'token' }

export interface TalyvorCallsNative {
  /** Every event since the last take, oldest first. The phone keeps them until the app takes them, so a call that rang
   * before the app's code was running is not lost. */
  takeCallEvents(): Promise<CallEvent[]>
  /** The iPhone's PushKit VoIP token, hex; null on Android or until PushKit gives one. */
  voipToken(): Promise<string | null>
  /** Shows name on the ringing call's screen, and in the phone's recent calls. */
  nameCall(call: string, name: string): Promise<void>
  /** Ends a call on the phone's call screen: rung out unanswered (`missed`), or ended elsewhere. */
  endCall(call: string, reason: 'missed' | 'ended'): Promise<void>
  /** Fired when there are events to take. */
  addListener(event: 'onCallEvent', listener: () => void): EventSubscription
}

/** null where the app runs without it: the web and Expo Go. */
export default requireOptionalNativeModule<TalyvorCallsNative>('TalyvorCalls')
