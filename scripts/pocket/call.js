// B68.52 — a call in pocket-shots' web export (metro.config.js swaps it in for src/call-encryption.ts, livekit-client and
// @livekit/react-native): the call's media and its encryption run only in the phone's own modules, which the web has
// not, so here a room reports the call encrypted with the chat's key and the other person joins, as LiveKit's does. Only
// against the shots BFF.
import { View } from 'react-native'

if (process.env.EXPO_PUBLIC_BFF_URL !== 'https://bff.pocket-shots.invalid') throw new Error('the pocket-shots call loads only against the shots BFF')

export const encryptCall = async () => ({ encryption: { e2eeManager: {} }, keys: {}, end: () => undefined })

export const RoomEvent = {
  ParticipantConnected: 'participantConnected',
  ParticipantDisconnected: 'participantDisconnected',
  TrackSubscribed: 'trackSubscribed',
  TrackUnsubscribed: 'trackUnsubscribed',
  TrackMuted: 'trackMuted',
  TrackUnmuted: 'trackUnmuted',
  LocalTrackPublished: 'localTrackPublished',
  LocalTrackUnpublished: 'localTrackUnpublished',
  Disconnected: 'disconnected',
  EncryptionError: 'encryptionError',
  ParticipantEncryptionStatusChanged: 'participantEncryptionStatusChanged',
}
export const Track = { Source: { Camera: 'camera', ScreenShare: 'screen_share' }, Kind: { Audio: 'audio', Video: 'video' } }

// B57.275 — a group call's people, in the call whose address ends /group: Dana with her camera on, Luca on voice alone;
// in one ending /big-group, nine people on voice, past video's 8. Their devices are the ones the check's answer for the
// group's devices lists, so the app hears and draws them.
const GROUP_CALLS = {
  group: [
    ['dev_dana', ['microphone', 'camera']],
    ['dev_luca', ['microphone']],
  ],
  'big-group': Array.from({ length: 9 }, (_, i) => [`dev_p${i + 1}`, ['microphone']]),
}
const person = (identity, sources) => {
  const pubs = new Map(
    sources.map((source) => {
      const pub = { kind: source === 'microphone' ? 'audio' : 'video', isSubscribed: false, isMuted: false, videoTrack: {}, setSubscribed: (on) => void (pub.isSubscribed = on) }
      return [source, pub]
    }),
  )
  return { identity, trackPublications: pubs, getTrackPublication: (source) => pubs.get(source) }
}

class Emitter {
  handlers = new Map()
  on(e, f) {
    this.handlers.set(e, [...(this.handlers.get(e) ?? []), f])
    return this
  }
  off(e, f) {
    this.handlers.set(e, (this.handlers.get(e) ?? []).filter((g) => g !== f))
    return this
  }
  emit(e, ...args) {
    for (const f of this.handlers.get(e) ?? []) f(...args)
  }
}

export class Room extends Emitter {
  isE2EEEnabled = false
  remoteParticipants = new Map()
  localParticipant = {
    pubs: new Map(),
    setMicrophoneEnabled: async () => undefined,
    setCameraEnabled: async function (on) {
      if (on) this.pubs.set('camera', { isMuted: false, videoTrack: null })
      else this.pubs.delete('camera')
    },
    // B68.53 — the phone's screen, shared.
    setScreenShareEnabled: async function (on) {
      if (on) this.pubs.set('screen_share', { isMuted: false, videoTrack: null })
      else this.pubs.delete('screen_share')
    },
    getTrackPublication(source) {
      return this.pubs.get(source)
    },
    setTrackSubscriptionPermissions: () => undefined,
  }
  async setE2EEEnabled() {}
  // B57.269 — a call whose address ends /their-screen is one where the other person shares their screen.
  async connect(url) {
    this.isE2EEEnabled = true
    this.emit(RoomEvent.ParticipantEncryptionStatusChanged, true, this.localParticipant)
    const screen = String(url).endsWith('/their-screen') ? { isSubscribed: true, isMuted: false, videoTrack: {} } : undefined
    const group = GROUP_CALLS[String(url).split('/').pop()]
    if (group) {
      setTimeout(() => {
        for (const [identity, sources] of group) {
          const p = person(identity, sources)
          this.remoteParticipants.set(identity, p)
          this.emit(RoomEvent.ParticipantConnected, p)
        }
      }, 0)
      return
    }
    setTimeout(() => {
      this.remoteParticipants.set('them', { getTrackPublication: (source) => (source === Track.Source.ScreenShare ? screen : undefined) })
      this.emit(RoomEvent.ParticipantConnected)
    }, 0)
  }
  async disconnect() {}
}

export const registerGlobals = () => undefined
export const AudioSession = { startAudioSession: async () => undefined, stopAudioSession: async () => undefined, selectAudioOutput: async () => undefined }
export const VideoView = () => <View />
export const ScreenCapturePickerView = () => <View />
