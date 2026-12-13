import { AudioSession, registerGlobals } from '@livekit/react-native'
import { BffError, type BffClient, type ChatCall, type ChatCallJoin, refusalText } from '@talyvor/bff-client'
import { type Participant, type RemoteParticipant, Room, RoomEvent, Track, type VideoTrack } from 'livekit-client'
import { Platform } from 'react-native'

import TalyvorCalls from '../modules/talyvor-calls'
import TalyvorMls, { Op } from '../modules/talyvor-mls'
import { type CallEncryption, encryptCall } from './call-encryption'
import { thisChatDevice } from './chat-device'
import { agentOfIdentity } from './group-chat'
import { personChatGroups } from './person-chat'

// B68.52 — a call in a person's chat (CHAT-DESIGN.md section 8, screen 8): voice or video, on LiveKit (Lens B68.48 and
// B68.49), encrypted with the chat's MLS keys (call-encryption.ts, B68.50). The call starts only once LiveKit reports
// this phone's end-to-end encryption active with that key: until then nothing is published, and if it never comes the
// call ends at Lens and doesn't start. Four controls: Mute, Speaker or Flip, Video or Camera, End.
// B68.53 — Share screen: this phone's screen as one more track, published only once the call is encrypted, so it is
// encrypted with the same key as the voice and video; on Android through its screen capture, on an iPhone through the
// broadcast extension (plugins/with-screen-share.js). Their shared screen takes the large tile in place of their camera.
// B68.83 — a call in a group, through the same call routes (Lens B68.49 takes any chat group) and keyed from the group's
// MLS exporter, switching at each epoch (call-keys.ts). Only the group's people's devices are heard and shown: an agent's
// device (Lens names it, and its own credential says "AI agent", B68.39) is never subscribed to, drawn or counted, and
// nobody else in the room is either; nor may it subscribe to this phone's tracks. Up to 32 people in a call, and video while it has up to 8. A call that has had more
// than two people in it ends for this phone on End, and goes on for the others: Lens ends it only when the last one leaves.

export type CallKind = 'voice' | 'video'

/** How long LiveKit has to report the call's encryption active before the call ends without starting. */
export const ENCRYPTED_WITHIN_MS = 10_000

export const notEncryptedText = 'This call can’t be encrypted on this phone, so it didn’t start.'
/** The most people in one group call, and the most while it is on video (INFERRED: keeps a phone's battery and data
 * reasonable). */
export const GROUP_CALL_MAX = 32
export const GROUP_CALL_VIDEO_MAX = 8
export const callFullText = `This call is full. A call holds up to ${GROUP_CALL_MAX} people.`
export const videoCappedText = `Video is for calls of up to ${GROUP_CALL_VIDEO_MAX} people.`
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
  /** a group call: each of the group's people in it besides this phone, in the order they joined */
  tiles: CallTile[]
  /** a group call with more than GROUP_CALL_VIDEO_MAX people: no camera, no shared screen, no video heard */
  videoCapped: boolean
}

/** One of the group's people in a group call: their device, whose it is, and what they show. */
export type CallTile = { device: string; person: string | null; track: VideoTrack | null; screen: boolean }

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
  tiles: [],
  videoCapped: false,
})

/** The devices a group call may hear and show: every live device of the group's people, device to person. An agent's
 * device is left out (and kept in agents) whether Lens names it as one or only its credential does. */
export async function callableDevices(client: BffClient, me: string, group: string): Promise<{ people: Map<string, string | null>; agents: Set<string> }> {
  const people = new Map<string, string | null>()
  const agents = new Set<string>()
  for (const d of await client.chatGroupDevices(me, group)) {
    const identity = TalyvorMls ? (await TalyvorMls.call(Op.trust, [d.credential, d.signature_key]))[0] : undefined
    if (d.agent || !d.person || (identity && agentOfIdentity(identity))) agents.add(d.device_id)
    else people.set(d.device_id, d.person)
  }
  return { people, agents }
}

let globals = false

/** One call on this phone, from Lens's answer to its end. */
export class ChatCallSession {
  view: CallView
  call: string | null = null
  private room: Room | null = null
  private keys: CallEncryption | null = null
  private readonly seen = new Set<(v: CallView) => void>()
  /** a group call: the devices it may hear and show, and the agents' it never does */
  private devices: { people: Map<string, string | null>; agents: Set<string> } | null = null
  /** the most people this group call has had in it, this phone included */
  private peak = 1
  /** this phone started the call */
  private placed = false

  /** A call with the person person, or in the group group (then person is null). */
  constructor(
    readonly person: string | null,
    readonly kind: CallKind,
    private readonly client: () => Promise<BffClient | null>,
    readonly group: string | null = null,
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

  /** The call's chat: the group, or the person's chat on this phone. */
  private async chat(): Promise<string | undefined> {
    if (this.group) return this.group
    return (await personChatGroups()).find((c) => c.person === this.person)?.group
  }

  /** Calls the person in their chat, or the group, on this phone: Lens rings their phones, and this phone joins the
   * call's room. */
  async place(): Promise<void> {
    try {
      const [client, device, group] = await Promise.all([this.client(), thisChatDevice(), this.chat()])
      if (!client || !device || !group) throw new Error(this.group ? 'Open the group on this phone first.' : 'Open your chat with them on this phone first.')
      const join = await client.startChatCall(device, group)
      this.placed = true
      await this.enter(join, group)
    } catch (err) {
      await this.end(whyNot(err))
    }
  }

  /** Joins a call answered on the phone's call screen (call-ring.ts), with Lens's answer to the join. */
  async answer(join: ChatCallJoin): Promise<void> {
    try {
      const group = await this.chat()
      if (!group) throw new Error(notStartedText)
      await this.enter(join, group)
    } catch (err) {
      await this.end(whyNot(err))
    }
  }

  /** Join on a group's "Call in progress": Lens's answer to the join, then the call. */
  async join(callId: string): Promise<void> {
    try {
      const [client, device] = await Promise.all([this.client(), thisChatDevice()])
      if (!client || !device || !this.group) throw new Error('Open the group on this phone first.')
      await this.enter(await client.joinChatCall(device, callId), this.group)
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
    if (this.group) {
      // Who the call may hear and show, before anything is heard.
      const [client, me] = await Promise.all([this.client(), thisChatDevice()])
      if (!client || !me) throw new Error(notStartedText)
      this.devices = await callableDevices(client, me, this.group)
      if (this.view.ended) return
    }
    if (!globals) {
      registerGlobals()
      globals = true
    }
    const room = new Room({ encryption: keys.encryption, adaptiveStream: true, dynacast: true })
    this.room = room
    const refresh = () => this.refresh()
    room
      .on(RoomEvent.ParticipantConnected, (who: RemoteParticipant) => {
        // Someone who joined the group since: its devices are read again before they are heard.
        if (this.devices && !this.devices.people.has(who.identity) && !this.devices.agents.has(who.identity)) void this.readDevices()
        refresh()
      })
      .on(RoomEvent.TrackPublished, refresh)
      .on(RoomEvent.TrackSubscribed, refresh)
      .on(RoomEvent.TrackUnsubscribed, refresh)
      .on(RoomEvent.TrackMuted, refresh)
      .on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.LocalTrackPublished, refresh)
      .on(RoomEvent.LocalTrackUnpublished, refresh)
      .on(RoomEvent.ParticipantDisconnected, () => {
        // A call between two people is over once the other one leaves; a group call that had more goes on until End.
        if (this.view.since != null && this.others(room).length === 0 && this.peak <= 2) void this.end()
        else refresh()
      })
      .on(RoomEvent.Disconnected, () => void this.end())
      .on(RoomEvent.EncryptionError, (_err: Error, who?: Participant) => {
        if (!who || who === room.localParticipant) void this.end(notEncryptedText)
      })
    await room.setE2EEEnabled(true)
    await AudioSession.startAudioSession()
    // A group call hears only the group's people: nothing is subscribed until refresh says whose it is.
    await room.connect(join.url, join.token, this.group ? { autoSubscribe: false } : undefined)
    if (!(await encrypted(room, ENCRYPTED_WITHIN_MS))) throw new Error(notEncryptedText)
    if (this.view.ended) return
    if (this.group && this.inCall(room).length + 1 > GROUP_CALL_MAX) throw new Error(callFullText)
    this.permit(room)
    // Only now, encrypted with the chat's key, does anything leave the phone.
    this.set({ encrypted: true })
    this.refresh()
    await room.localParticipant.setMicrophoneEnabled(true)
    if (this.view.camera) await room.localParticipant.setCameraEnabled(true, { facingMode: 'user' })
    if (this.view.speaker) await output(true)
    this.refresh()
  }

  /** Reads the group's devices again, then hears and shows whoever is now one of its people's. */
  private async readDevices() {
    const [client, me] = await Promise.all([this.client(), thisChatDevice()]).catch(() => [null, null] as const)
    if (!client || !me || !this.group) return
    this.devices = await callableDevices(client, me, this.group).catch(() => this.devices)
    if (this.room) this.permit(this.room)
    this.refresh()
  }

  /** A group call publishes to the group's people alone: LiveKit lets nobody else subscribe to this phone's tracks. */
  private permit(room: Room) {
    if (!this.group) return
    room.localParticipant.setTrackSubscriptionPermissions(
      false,
      [...(this.devices?.people.keys() ?? [])].map((id) => ({ participantIdentity: id, allowAll: true })),
    )
  }

  /** The group's people in the call besides this phone; anyone else in the room is not in the call for this phone. */
  private inCall(room: Room): RemoteParticipant[] {
    return [...room.remoteParticipants.values()].filter((p) => this.devices?.people.has(p.identity))
  }

  /** Everyone else in the room who could still be talking: all but an agent's device. */
  private others(room: Room): RemoteParticipant[] {
    return [...room.remoteParticipants.values()].filter((p) => !this.devices?.agents.has(p.identity))
  }

  private refresh() {
    const room = this.room
    if (!room || this.view.ended) return
    if (this.group) return this.refreshGroup(room)
    const them = [...room.remoteParticipants.values()][0]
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

  /** A group call: subscribes to the group's people alone (their video only while video is allowed), draws a tile for
   * each, and past GROUP_CALL_VIDEO_MAX people turns this phone's camera and shared screen off. */
  private refreshGroup(room: Room) {
    const people = this.inCall(room)
    this.peak = Math.max(this.peak, people.length + 1)
    const videoCapped = people.length + 1 > GROUP_CALL_VIDEO_MAX
    for (const p of room.remoteParticipants.values()) {
      const member = this.devices?.people.has(p.identity) ?? false
      for (const pub of p.trackPublications.values()) {
        const want = member && (pub.kind === Track.Kind.Audio || !videoCapped)
        if (pub.isSubscribed !== want) pub.setSubscribed(want)
      }
    }
    const local = room.localParticipant
    if (videoCapped && this.view.encrypted) {
      if (local.getTrackPublication(Track.Source.Camera)) void local.setCameraEnabled(false).catch(() => undefined)
      if (local.getTrackPublication(Track.Source.ScreenShare)) void local.setScreenShareEnabled(false).catch(() => undefined)
    }
    const tiles = people.map((p): CallTile => {
      const screen = shown(p.getTrackPublication(Track.Source.ScreenShare))
      return { device: p.identity, person: this.devices?.people.get(p.identity) ?? null, track: screen ?? shown(p.getTrackPublication(Track.Source.Camera)), screen: screen != null }
    })
    const mine = local.getTrackPublication(Track.Source.Camera)
    this.set({
      since: this.view.since ?? (people.length ? Date.now() : null),
      tiles,
      videoCapped,
      camera: this.view.camera && !videoCapped,
      mine: !videoCapped && mine && !mine.isMuted ? ((mine.videoTrack as VideoTrack | undefined) ?? null) : null,
      sharing: !videoCapped && local.getTrackPublication(Track.Source.ScreenShare) != null,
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
    if (camera && this.view.videoCapped) return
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
    if (!room || this.view.sharing || this.view.videoCapped) return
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
    this.set({ ended: true, error, encrypted: false, theirs: null, theirScreen: false, mine: null, sharing: false, tiles: [] })
    const room = this.room
    this.room = null
    // A group call goes on for the others: Lens ends it only when this phone is the last one in it, or never got into
    // a call it started. A person's call ends for both.
    const forAll = !this.group || (room ? this.others(room).length === 0 : this.placed)
    await room?.disconnect().catch(() => undefined)
    this.keys?.end()
    this.keys = null
    await AudioSession.stopAudioSession().catch(() => undefined)
    if (current === this) current = null
    await this.hangUp(forAll)
  }

  /** Ends the call on the phone's call screen, and at Lens unless others are still in it (forAll false). */
  private async hangUp(forAll = true) {
    const call = this.call
    if (!call) return
    await TalyvorCalls?.endCall(call, 'ended').catch(() => undefined)
    if (!forAll) return
    const [client, device] = await Promise.all([this.client(), thisChatDevice()]).catch(() => [null, null] as const)
    if (client && device) await client.endChatCall(device, call).catch(() => undefined)
  }
}

/** A video track to draw: subscribed and not muted. */
const shown = (p: ReturnType<Participant['getTrackPublication']>) => (p?.isSubscribed && !p.isMuted ? ((p.videoTrack as VideoTrack | undefined) ?? null) : null)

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

/** Joins the call answered on the phone's call screen, in the person's chat or the group. It opens as a voice call. */
export function answerCall(client: () => Promise<BffClient | null>, person: string | null, join: ChatCallJoin, group: string | null = null): ChatCallSession {
  const s = open(new ChatCallSession(person, 'voice', client, group))
  void s.answer(join)
  return s
}

/** Calls everyone in the group on this phone. */
export function placeGroupCall(client: () => Promise<BffClient | null>, group: string, kind: CallKind): ChatCallSession {
  const s = open(new ChatCallSession(null, kind, client, group))
  void s.place()
  return s
}

/** Join on the group's "Call in progress". The call already on this phone is the one opened again. */
export function joinGroupCall(client: () => Promise<BffClient | null>, group: string, callId: string): ChatCallSession {
  if (current?.call === callId && !current.view.ended) return current
  const s = open(new ChatCallSession(null, 'voice', client, group))
  void s.join(callId)
  return s
}

/** The group's call in progress, from Lens's call record: one that rings or was answered and hasn't ended. */
export function callInProgress(calls: readonly ChatCall[]): ChatCall | null {
  return calls.find((c) => c.ended_at == null) ?? null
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
