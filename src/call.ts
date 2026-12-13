import { AudioSession, registerGlobals } from '@livekit/react-native'
import { BffError, type BffClient, type ChatCall, type ChatCallJoin, refusalText } from '@talyvor/bff-client'
import { type Participant, Room, RoomEvent, Track, type VideoTrack } from 'livekit-client'
import { Platform } from 'react-native'

import TalyvorCalls from '../modules/talyvor-calls'
import { type CallEncryption, encryptCall } from './call-encryption'
import { thisChatDevice } from './chat-device'
import { personChatGroups } from './person-chat'

// B68.52 — a call in a person's chat (CHAT-DESIGN.md section 8, screen 8): voice or video, on LiveKit (Lens B68.48 and
// B68.49), encrypted with the chat's MLS keys (call-encryption.ts, B68.50). The call starts only once LiveKit reports
// this phone's end-to-end encryption active with that key: until then nothing is published, and if it never comes the
// call ends at Lens and doesn't start. Four controls: Mute, Speaker or Flip, Video or Camera, End.
// B68.53 — Share screen: this phone's screen as one more track, published only once the call is encrypted, so it is
// encrypted with the same key as the voice and video; on Android through its screen capture, on an iPhone through the
// broadcast extension (plugins/with-screen-share.js). Their shared screen takes the large tile in place of their camera.

export type CallKind = 'voice' | 'video'

/** How long LiveKit has to report the call's encryption active before the call ends without starting. */
export const ENCRYPTED_WITHIN_MS = 10_000

export const notEncryptedText = 'This call can’t be encrypted on this phone, so it didn’t start.'
const notStartedText = 'The call didn’t start. Check your connection and try again.'
const leftText = 'This phone left the chat, so the call ended.'

/** What the call screen draws. */
export type CallView = {
  /** LiveKit reports this phone's end-to-end encryption active with the chat's key: the chip shows, media flows. */
  encrypted: boolean
  /** when the other person joined; null while it rings */
  since: number | null
  ended: boolean
  /** why it ended, when not by a press of End or the other person leaving */
  error: string
  muted: boolean
  speaker: boolean
  camera: boolean
  front: boolean
  theirs: VideoTrack | null
  /** `theirs` is their shared screen, not their camera */
  theirScreen: boolean
  mine: VideoTrack | null
  /** this phone's screen is shared in the call: the "You're sharing your screen" bar shows, with Stop */
  sharing: boolean
}

const fresh = (kind: CallKind): CallView => ({
  encrypted: false,
  since: null,
  ended: false,
  error: '',
  muted: false,
  speaker: kind === 'video',
  camera: kind === 'video',
  front: true,
  theirs: null,
  theirScreen: false,
  mine: null,
  sharing: false,
})

let globals = false

/** One call on this phone, from Lens's answer to its end. */
export class ChatCallSession {
  view: CallView
  call: string | null = null
  private room: Room | null = null
  private keys: CallEncryption | null = null
  private readonly seen = new Set<(v: CallView) => void>()

  constructor(
    readonly person: string,
    readonly kind: CallKind,
    private readonly client: () => Promise<BffClient | null>,
  ) {
    this.view = fresh(kind)
  }

  /** Runs f with the call as it is now and on each change. */
  watch(f: (v: CallView) => void): () => void {
    this.seen.add(f)
    f(this.view)
    return () => void this.seen.delete(f)
  }

  private set(change: Partial<CallView>) {
    this.view = { ...this.view, ...change }
    for (const f of this.seen) f(this.view)
  }

  /** Calls the person in their chat on this phone: Lens rings their phones, and this phone joins the call's room. */
  async place(): Promise<void> {
    try {
      const [client, device, chats] = await Promise.all([this.client(), thisChatDevice(), personChatGroups()])
      const group = chats.find((c) => c.person === this.person)?.group
      if (!client || !device || !group) throw new Error('Open your chat with them on this phone first.')
      const join = await client.startChatCall(device, group)
      await this.enter(join, group)
    } catch (err) {
      await this.end(whyNot(err))
    }
  }

  /** Joins a call answered on the phone's call screen (call-ring.ts), with Lens's answer to the join. */
  async answer(join: ChatCallJoin): Promise<void> {
    try {
      const group = (await personChatGroups()).find((c) => c.person === this.person)?.group
      if (!group) throw new Error(notStartedText)
      await this.enter(join, group)
    } catch (err) {
      await this.end(whyNot(err))
    }
  }

  private async enter(join: ChatCallJoin, group: string) {
    this.call = join.call.call_id
    // Ended while Lens answered: the call ends there too.
    if (this.view.ended) return this.hangUp()
    // The call's key is the chat's: a phone that can't derive it never joins the room.
    let keys: CallEncryption
    try {
      keys = await encryptCall(group, this.call, () => void this.end(leftText))
    } catch {
      throw new Error(notEncryptedText)
    }
    if (this.view.ended) return keys.end()
    this.keys = keys
    if (!globals) {
      registerGlobals()
      globals = true
    }
    const room = new Room({ encryption: keys.encryption, adaptiveStream: true, dynacast: true })
    this.room = room
    const refresh = () => this.refresh()
    room
      .on(RoomEvent.ParticipantConnected, refresh)
      .on(RoomEvent.TrackSubscribed, refresh)
      .on(RoomEvent.TrackUnsubscribed, refresh)
      .on(RoomEvent.TrackMuted, refresh)
      .on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.LocalTrackPublished, refresh)
      .on(RoomEvent.LocalTrackUnpublished, refresh)
      .on(RoomEvent.ParticipantDisconnected, () => {
        // A call between two people is over once the other one leaves.
        if (this.view.since != null && room.remoteParticipants.size === 0) void this.end()
        else refresh()
      })
      .on(RoomEvent.Disconnected, () => void this.end())
      .on(RoomEvent.EncryptionError, (_err: Error, who?: Participant) => {
        if (!who || who === room.localParticipant) void this.end(notEncryptedText)
      })
    await room.setE2EEEnabled(true)
    await AudioSession.startAudioSession()
    await room.connect(join.url, join.token)
    if (!(await encrypted(room, ENCRYPTED_WITHIN_MS))) throw new Error(notEncryptedText)
    if (this.view.ended) return
    // Only now, encrypted with the chat's key, does anything leave the phone.
    this.set({ encrypted: true })
    await room.localParticipant.setMicrophoneEnabled(true)
    if (this.view.camera) await room.localParticipant.setCameraEnabled(true, { facingMode: 'user' })
    if (this.view.speaker) await output(true)
    this.refresh()
  }

  private refresh() {
    const room = this.room
    if (!room || this.view.ended) return
    const them = [...room.remoteParticipants.values()][0]
    const shown = (p: ReturnType<Participant['getTrackPublication']>) => (p?.isSubscribed && !p.isMuted ? ((p.videoTrack as VideoTrack | undefined) ?? null) : null)
    // Their shared screen, when they share it, in place of their camera.
    const screen = shown(them?.getTrackPublication(Track.Source.ScreenShare))
    const mine = room.localParticipant.getTrackPublication(Track.Source.Camera)
    this.set({
      since: this.view.since ?? (them ? Date.now() : null),
      theirs: screen ?? shown(them?.getTrackPublication(Track.Source.Camera)),
      theirScreen: screen != null,
      mine: mine && !mine.isMuted ? ((mine.videoTrack as VideoTrack | undefined) ?? null) : null,
      // Stopped from the phone's own controls (Control Center, Android's notification), the bar goes with it.
      sharing: room.localParticipant.getTrackPublication(Track.Source.ScreenShare) != null,
    })
  }

  /** Mute: the microphone off, or on again. */
  async mute() {
    const room = this.live()
    if (!room) return
    const muted = !this.view.muted
    await room.localParticipant.setMicrophoneEnabled(!muted)
    this.set({ muted })
  }

  /** Speaker: the call through the loudspeaker, or back to the phone's earpiece. */
  async speaker() {
    if (!this.live()) return
    const speaker = !this.view.speaker
    await output(speaker)
    this.set({ speaker })
  }

  /** Video on a voice call, Camera on a video call: this phone's camera on, or off. */
  async camera() {
    const room = this.live()
    if (!room) return
    const camera = !this.view.camera
    await room.localParticipant.setCameraEnabled(camera, { facingMode: this.view.front ? 'user' : 'environment' })
    this.set({ camera })
    this.refresh()
  }

  /** Flip: the front camera or the back one. */
  async flip() {
    const room = this.live()
    const track = room?.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack
    if (!track) return
    const front = !this.view.front
    await track.restartTrack({ facingMode: front ? 'user' : 'environment' })
    this.set({ front })
  }

  /** Share screen: this phone's screen into the call, after pick (an iPhone's broadcast picker) shows the phone's own
   * start. Android asks its own permission first; a no there shares nothing. */
  async share(pick?: () => Promise<void>) {
    const room = this.live()
    if (!room || this.view.sharing) return
    try {
      await pick?.()
      await room.localParticipant.setScreenShareEnabled(true)
    } catch {
      // Not started at the phone's own prompt: nothing is shared, and the call goes on.
    }
    this.refresh()
  }

  /** Stop: this phone's screen out of the call, and the phone's own broadcast ended with it. */
  async stopSharing() {
    const room = this.live()
    if (!room) return
    await room.localParticipant.setScreenShareEnabled(false).catch(() => undefined)
    this.refresh()
  }

  private live(): Room | null {
    return this.view.encrypted && !this.view.ended ? this.room : null
  }

  /** End: leaves the call's room, forgets its key and ends the call at Lens and on the phone's call screen. A call that
   * Lens hasn't answered yet is ended there once it does. */
  async end(error = '') {
    if (this.view.ended) return
    this.set({ ended: true, error, encrypted: false, theirs: null, theirScreen: false, mine: null, sharing: false })
    const room = this.room
    this.room = null
    await room?.disconnect().catch(() => undefined)
    this.keys?.end()
    this.keys = null
    await AudioSession.stopAudioSession().catch(() => undefined)
    if (current === this) current = null
    await this.hangUp()
  }

  /** Ends the call at Lens and on the phone's call screen. */
  private async hangUp() {
    const call = this.call
    if (!call) return
    await TalyvorCalls?.endCall(call, 'ended').catch(() => undefined)
    const [client, device] = await Promise.all([this.client(), thisChatDevice()]).catch(() => [null, null] as const)
    if (client && device) await client.endChatCall(device, call).catch(() => undefined)
  }
}

/** Why a call didn't start, in one sentence: Lens's (with calls off, "Calls aren't on yet."), or the phone's. */
function whyNot(err: unknown): string {
  if (err instanceof BffError) return err.status === 503 && err.sentence ? err.sentence : err.status < 500 && err.sentence ? refusalText(err) : notStartedText
  return err instanceof Error && err.message ? err.message : notStartedText
}

/** Resolves true once LiveKit reports this phone's end-to-end encryption active, false after ms without it. */
function encrypted(room: Room, ms: number): Promise<boolean> {
  if (room.isE2EEEnabled) return Promise.resolve(true)
  return new Promise((done) => {
    const on = (enabled: boolean, who?: Participant) => {
      if (who !== room.localParticipant) return
      clearTimeout(timer)
      room.off(RoomEvent.ParticipantEncryptionStatusChanged, on)
      done(enabled)
    }
    const timer = setTimeout(() => {
      room.off(RoomEvent.ParticipantEncryptionStatusChanged, on)
      done(false)
    }, ms)
    room.on(RoomEvent.ParticipantEncryptionStatusChanged, on)
  })
}

/** The loudspeaker, or the phone's earpiece. */
function output(speaker: boolean) {
  return AudioSession.selectAudioOutput(Platform.OS === 'ios' ? (speaker ? 'force_speaker' : 'default') : speaker ? 'speaker' : 'earpiece')
}

let current: ChatCallSession | null = null

/** The call on this phone now, if one is on. */
export const currentCall = () => current

/** Opens a call: a call already on is ended first, as one phone takes one call. */
function open(session: ChatCallSession) {
  void current?.end()
  current = session
  return session
}

/** Calls the person personId in their chat on this phone. */
export function placeCall(client: () => Promise<BffClient | null>, person: string, kind: CallKind): ChatCallSession {
  const s = open(new ChatCallSession(person, kind, client))
  void s.place()
  return s
}

/** Joins the call answered on the phone's call screen, in the person's chat. It opens as a voice call. */
export function answerCall(client: () => Promise<BffClient | null>, person: string, join: ChatCallJoin): ChatCallSession {
  const s = open(new ChatCallSession(person, 'voice', client))
  void s.answer(join)
  return s
}

/** "Voice call · 00:42": the kind, and how long since the other person joined, or "Ringing" before they do. */
export function callStatus(kind: CallKind, since: number | null, now: number): string {
  const words = kind === 'video' ? 'Video call' : 'Voice call'
  if (since == null) return `${words} · Ringing`
  const s = Math.max(0, Math.floor((now - since) / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return `${words} · ${h ? `${h}:${mm}` : mm}:${ss}`
}

/** A call that ended, as its centred line in the chat: "Missed call" when nobody answered, otherwise "Call ended". */
export function callLineWords(call: Pick<ChatCall, 'answered'>): string {
  return call.answered ? 'Call ended' : 'Missed call'
}

/** The calls of a chat that ended, from Lens's call record, oldest first, each at the time it ended. */
export function endedCalls(calls: readonly ChatCall[]): (ChatCall & { ended_at: string })[] {
  return calls.filter((c): c is ChatCall & { ended_at: string } => c.ended_at != null).sort((a, b) => Date.parse(a.ended_at) - Date.parse(b.ended_at))
}

/** The calls in the chat with the person personId, as Lens records them; none while the chat isn't on this phone. */
export async function personChatCalls(client: BffClient, person: string): Promise<ChatCall[]> {
  const [device, chats] = await Promise.all([thisChatDevice(), personChatGroups()])
  const group = chats.find((c) => c.person === person)?.group
  return device && group ? client.chatGroupCalls(device, group) : []
}
