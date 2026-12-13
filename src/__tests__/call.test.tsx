import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library'

import type { ChatCallJoin } from '@talyvor/bff-client'
import { ChatCallSession, ENCRYPTED_WITHIN_MS, notEncryptedText } from '../call'
import type { Line } from '../person-chat'

// B68.52 — a call in a person's chat (CHAT-DESIGN.md section 8, screen 8). LiveKit's Room is a stand-in that reports
// this phone's end-to-end encryption as the real one does (RoomEvent.ParticipantEncryptionStatusChanged for the local
// participant), or never; the call's key is call-encryption.ts's (tested in call-keys.test.ts), here a member's or a
// refusal. Lens is the BFF's call routes, answered by fetch.

jest.setTimeout(60_000)

/** What happened on the phone, in order: the encryption reported, a track published, the room left, a sound route. */
const mockLog: string[] = []
const mockLiveKit = { encrypts: true, rooms: [] as { join(sharing?: string[]): void; stopShareFromPhone(): void }[] }
jest.mock('livekit-client', () => {
  const actual = jest.requireActual('livekit-client')
  const { EventEmitter: MockEmitter } = jest.requireActual('events')
  class Local {
    identity = 'me'
    pubs = new Map<string, { isMuted: boolean; videoTrack: object }>()
    setMicrophoneEnabled = jest.fn(async (on: boolean) => void mockLog.push(`microphone ${on ? 'on' : 'off'}`))
    setCameraEnabled = jest.fn(async (on: boolean, opts: { facingMode: string }) => {
      mockLog.push(`camera ${on ? `on ${opts.facingMode}` : 'off'}`)
      if (on) this.pubs.set('camera', { isMuted: false, videoTrack: { restartTrack: async (o: { facingMode: string }) => void mockLog.push(`camera flipped to ${o.facingMode}`) } })
      else this.pubs.delete('camera')
    })
    setScreenShareEnabled = jest.fn(async (on: boolean) => {
      mockLog.push(`screen ${on ? 'shared' : 'stopped'}`)
      if (on) this.pubs.set('screen_share', { isMuted: false, videoTrack: {} })
      else this.pubs.delete('screen_share')
    })
    getTrackPublication(source: string) {
      return this.pubs.get(source)
    }
  }
  class Room extends MockEmitter {
    isE2EEEnabled = false
    localParticipant = new Local()
    remoteParticipants = new Map<string, { getTrackPublication: (source: string) => object | undefined }>()
    mockOptions: { encryption?: unknown }
    constructor(mockOptions: { encryption?: unknown }) {
      super()
      this.mockOptions = mockOptions
      mockLiveKit.rooms.push(this)
    }
    setE2EEEnabled = jest.fn(async () => undefined)
    connect = jest.fn(async () => {
      mockLog.push('connected')
      if (!mockLiveKit.encrypts || !this.mockOptions.encryption) return
      this.isE2EEEnabled = true
      mockLog.push('encrypted')
      this.emit(actual.RoomEvent.ParticipantEncryptionStatusChanged, true, this.localParticipant)
    })
    disconnect = jest.fn(async () => void mockLog.push('left the room'))
    /** The other person joins, sharing the tracks named. */
    join(sharing: string[] = []) {
      const track = { isSubscribed: true, isMuted: false, videoTrack: {} }
      this.remoteParticipants.set('them', { getTrackPublication: (source: string) => (sharing.includes(source) ? track : undefined) })
      this.emit(actual.RoomEvent.ParticipantConnected)
    }
    /** The phone's own controls stop this phone's shared screen (Control Center, Android's notification). */
    stopShareFromPhone() {
      this.localParticipant.pubs.delete('screen_share')
      this.emit(actual.RoomEvent.LocalTrackUnpublished)
    }
  }
  return { RoomEvent: actual.RoomEvent, Track: { Source: { Camera: 'camera', ScreenShare: 'screen_share' } }, Room }
})
jest.mock('@livekit/react-native', () => ({
  registerGlobals: () => undefined,
  AudioSession: {
    startAudioSession: async () => undefined,
    stopAudioSession: async () => undefined,
    selectAudioOutput: async (to: string) => void mockLog.push(`sound to ${to}`),
  },
  VideoView: () => null,
}))
/** The chat's key: a member of the chat derives it; a phone that isn't one can't. */
const mockKeys = { member: true, ended: 0 }
jest.mock('../call-encryption', () => ({
  encryptCall: async () => {
    if (!mockKeys.member) throw new Error('not a member')
    return { encryption: { e2eeManager: {} }, keys: {}, end: () => void mockKeys.ended++ }
  },
}))
const mockNative = { ended: [] as string[] }
jest.mock('../../modules/talyvor-calls', () => ({
  __esModule: true,
  default: { endCall: async (call: string) => void mockNative.ended.push(call), addListener: () => ({ remove: () => undefined }), takeCallEvents: async () => [], voipToken: async () => null },
}))

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: async () => undefined,
  useAudioRecorder: () => ({}),
  createAudioPlayer: () => ({ play: () => undefined, remove: () => undefined }),
}))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))
jest.mock('../chat-device', () => ({ ...jest.requireActual('../chat-device'), thisChatDevice: async () => 'dev_me', signChatDeviceSession: async () => 'signed' }))
const yesterday = new Date(Date.now() - 86_400_000)
const at = (minutes: number) => new Date(yesterday.getTime() + minutes * 60_000).toISOString()
const mockLines: Line[] = [{ key: 's1', at: at(0), from: 'them', said: { t: 'text', words: 'Call me when you land' } }]
jest.mock('../person-chat', () => ({
  ...jest.requireActual('../person-chat'),
  chatsOnThisPhone: () => true,
  chatDeviceOn: async () => true,
  openPersonChat: async () => ({ lines: mockLines, unread: 0 }),
  markPersonChatRead: async () => undefined,
  personChatGroups: async () => [{ person: 'cp_dana', group: 'g_dana' }],
}))

const join: ChatCallJoin = {
  call: { call_id: 'call_1', started_at: at(1), ended_at: null, answered: false },
  url: 'wss://calls.talyvor.test',
  token: 'livekit-token',
  expires_at: at(2),
}
/** What the phone asked Lens, by method and path. */
let asked: string[] = []

beforeEach(() => {
  mockLog.length = 0
  mockLiveKit.encrypts = true
  mockLiveKit.rooms = []
  mockKeys.member = true
  mockKeys.ended = 0
  mockNative.ended = []
  asked = []
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    const route = `${init.method ?? 'GET'} ${path}`
    asked.push(route)
    switch (route) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/chat/contacts':
        return json({ contacts: [{ id: 'cp_dana', name: 'Dana Reyes', handle: 'dana', identity_checked: true }], asked_me: [], asked: [], blocked: [] })
      case 'POST /api/chat/devices/dev_me/session/challenge':
        return json({ challenge: 'c' })
      case 'POST /api/chat/devices/dev_me/session':
        return json({ token: 'device-session', expires_at: '2099-01-01T00:00:00Z' })
      case 'POST /api/chat/calls':
        return json(join, 201)
      case 'POST /api/chat/calls/call_1/end':
        return json({ ...join.call, ended_at: new Date().toISOString() })
      case 'GET /api/chat/groups/g_dana/calls':
        return json({
          calls: [
            { call_id: 'call_0', started_at: at(30), ended_at: at(31), answered: true },
            { call_id: 'call_m', started_at: at(10), ended_at: at(11), answered: false },
          ],
        })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
})

afterEach(() => jest.useRealTimers())

function lens() {
  return {
    startChatCall: jest.fn(async () => join),
    endChatCall: jest.fn(async () => join.call),
  }
}
const session = (client: ReturnType<typeof lens>) => new ChatCallSession('cp_dana', 'voice', async () => client as never)

test('the call starts only once LiveKit reports it encrypted with the chat’s key; never reported, it ends unstarted', async () => {
  // Reported: only then is the microphone published, and the chip shows.
  const ok = session(lens())
  await ok.place()
  expect(ok.view.encrypted).toBe(true)
  expect(mockLog).toEqual(['connected', 'encrypted', 'microphone on'])
  expect(mockLiveKit.rooms).toHaveLength(1)

  // Never reported: nothing is published, the room is left and the call ends at Lens and on the phone's call screen.
  mockLog.length = 0
  mockLiveKit.encrypts = false
  jest.useFakeTimers()
  const client = lens()
  const never = session(client)
  const placing = never.place()
  await jest.advanceTimersByTimeAsync(ENCRYPTED_WITHIN_MS)
  await placing
  expect(never.view).toMatchObject({ encrypted: false, ended: true, error: notEncryptedText })
  expect(mockLog).toEqual(['connected', 'left the room'])
  expect(client.endChatCall).toHaveBeenCalledWith('dev_me', 'call_1')
  expect(mockNative.ended).toEqual(['call_1'])
  expect(mockKeys.ended).toBe(1)

  // A phone that can't derive the chat's key never joins the room at all.
  mockKeys.member = false
  const outsider = lens()
  const refused = session(outsider)
  await refused.place()
  expect(refused.view).toMatchObject({ encrypted: false, ended: true, error: notEncryptedText })
  expect(mockLiveKit.rooms).toHaveLength(2)
  expect(outsider.endChatCall).toHaveBeenCalledWith('dev_me', 'call_1')
})

test('Call in Dana’s chat opens Voice or Video; the call’s four controls: Mute, Speaker or Flip, Video or Camera, End', async () => {
  await renderRouter('./src/app', { initialUrl: '/people/cp_dana' })
  await fireEvent.press(await screen.findByRole('button', { name: 'Call Dana Reyes' }))
  const pick = within(await screen.findByTestId('pchat-call'))
  expect(pick.getByText('Call Dana')).toBeTruthy()
  expect(pick.getAllByText('End-to-end encrypted')).toHaveLength(2)
  expect(pick.getByText('A call rings on the other phone’s own call screen.')).toBeTruthy()
  // B57.267 — each row's mark sits in a round 42 tile, as the reference's SH.callPick draws it.
  for (const kind of ['voice', 'video']) expect(pick.getByTestId(`call-pick-${kind}`)).toHaveStyle({ width: 42, height: 42, borderRadius: 21 })
  await fireEvent.press(pick.getByText('Voice call'))

  expect(await screen.findByTestId('call-encrypted')).toBeTruthy()
  expect(screen.getByText('End-to-end encrypted')).toBeTruthy()
  expect(asked).toContain('POST /api/chat/calls')
  expect(screen.getByTestId('call-status')).toHaveTextContent('Voice call · Ringing')
  await act(async () => mockLiveKit.rooms[0]!.join())
  expect(screen.getByTestId('call-status')).toHaveTextContent('Voice call · 00:00')
  expect(screen.getByText('DR')).toBeTruthy()
  expect(screen.getByText('Dana Reyes')).toBeTruthy()

  // Voice: Mute, Speaker, Video, End; End alone is drawn in the danger fill.
  for (const name of ['Mute', 'Speaker', 'Video', 'End']) expect(screen.getByRole('button', { name })).toBeTruthy()
  expect(screen.getByTestId('call-end')).toHaveStyle({ backgroundColor: '#C0262D' })
  for (const name of ['mute', 'speaker', 'video']) expect(screen.getByTestId(`call-${name}`)).not.toHaveStyle({ backgroundColor: '#C0262D' })

  mockLog.length = 0
  await fireEvent.press(screen.getByRole('button', { name: 'Mute' }))
  expect(await screen.findByRole('button', { name: 'Muted' })).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Speaker' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Video' }))
  // Video: their camera as the large tile, You in the small one, and Flip and Camera in place of Speaker and Video.
  expect(await screen.findByLabelText('Dana’s camera')).toBeTruthy()
  expect(screen.getByTestId('call-you')).toBeTruthy()
  // B57.267 — their tile is the account's two colours over the dark tile, at 150°, as the reference's .vid draws it.
  // react-native-svg hands the native view its stops as [offset, ARGB, …].
  type Host = { type: unknown; props: Record<string, unknown>; children: (Host | string)[] }
  const find = (n: Host): Host | undefined => (n.type === 'RNSVGLinearGradient' ? n : n.children.filter((x): x is Host => typeof x !== 'string').map(find).find(Boolean))
  const stops = find(screen.getByTestId('call-video-wash') as unknown as Host)!.props.gradient as number[]
  expect(stops.filter((_, i) => i % 2).map((argb) => `#${(argb >>> 0).toString(16).slice(2).toUpperCase()}`)).toEqual(['#974E1B', '#233A8E'])
  expect(screen.getByTestId('call-status')).toHaveTextContent('Video call · 00:00')
  await fireEvent.press(screen.getByRole('button', { name: 'Flip' }))
  await fireEvent.press(screen.getByRole('button', { name: 'Camera' }))
  expect(mockLog).toEqual(['microphone off', 'sound to force_speaker', 'camera on user', 'camera flipped to environment', 'camera off'])

  await fireEvent.press(screen.getByRole('button', { name: 'End' }))
  expect(await screen.findByLabelText('Message Dana')).toBeTruthy()
  expect(mockLog.at(-1)).toBe('left the room')
  expect(asked).toContain('POST /api/chat/calls/call_1/end')
  expect(mockKeys.ended).toBe(1)
})

test('a missed or ended call is a centred line in the chat, drawn from Lens’s call record where it ended', async () => {
  await renderRouter('./src/app', { initialUrl: '/people/cp_dana' })
  const clock = (iso: string) => {
    const d = new Date(iso)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const lines = await screen.findAllByTestId('pchat-call-line')
  expect(lines.map((l) => within(l).getByText(/call/i).props.children)).toEqual([`Missed call · ${clock(at(11))}`, `Call ended · ${clock(at(31))}`])
  expect(asked).toContain('GET /api/chat/groups/g_dana/calls')
})

test('Share screen shares this phone’s screen into the encrypted call with its bar; Stop, or the phone’s own stop, ends it', async () => {
  await renderRouter('./src/app', { initialUrl: '/people/cp_dana' })
  await fireEvent.press(await screen.findByRole('button', { name: 'Call Dana Reyes' }))
  await fireEvent.press(within(await screen.findByTestId('pchat-call')).getByText('Voice call'))
  expect(await screen.findByTestId('call-encrypted')).toBeTruthy()
  await act(async () => mockLiveKit.rooms[0]!.join())
  expect(screen.queryByTestId('call-sharing')).toBeNull()
  // B57.269 — Share screen is Pocket's chip, as the thread's quick chips draw one you press: cloud-2 on the frosted call
  // (where it was the controls' cloud), the chip's outline, 40 high.
  expect(screen.getByTestId('call-share')).toHaveStyle({ height: 40, backgroundColor: 'rgba(255,255,255,0.5)', boxShadow: 'inset 0 0 0 1px rgba(17,18,22,0.08)' })

  mockLog.length = 0
  await fireEvent.press(screen.getByRole('button', { name: 'Share screen' }))
  const bar = await screen.findByTestId('call-sharing')
  expect(within(bar).getByText('You’re sharing your screen')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull()
  // Shared only after the call was reported encrypted with the chat's key: the same key as the voice.
  expect(mockLog).toEqual(['screen shared'])

  await fireEvent.press(within(bar).getByRole('button', { name: 'Stop' }))
  expect(mockLog).toEqual(['screen shared', 'screen stopped'])
  expect(screen.queryByTestId('call-sharing')).toBeNull()
  expect(screen.getByRole('button', { name: 'Share screen' })).toBeTruthy()

  // Stopped from the phone's own controls, the bar goes with it.
  await fireEvent.press(screen.getByRole('button', { name: 'Share screen' }))
  expect(await screen.findByTestId('call-sharing')).toBeTruthy()
  await act(async () => mockLiveKit.rooms[0]!.stopShareFromPhone())
  expect(screen.queryByTestId('call-sharing')).toBeNull()

  // Ending the call ends the sharing too: the room is left with it.
  await fireEvent.press(screen.getByRole('button', { name: 'Share screen' }))
  await fireEvent.press(screen.getByRole('button', { name: 'End' }))
  expect(await screen.findByLabelText('Message Dana')).toBeTruthy()
  expect(mockLog.at(-1)).toBe('left the room')
})

test('their shared screen takes the large tile in place of their camera', async () => {
  await renderRouter('./src/app', { initialUrl: '/people/cp_dana' })
  await fireEvent.press(await screen.findByRole('button', { name: 'Call Dana Reyes' }))
  await fireEvent.press(within(await screen.findByTestId('pchat-call')).getByText('Voice call'))
  expect(await screen.findByTestId('call-encrypted')).toBeTruthy()
  await act(async () => mockLiveKit.rooms[0]!.join(['camera', 'screen_share']))
  expect(await screen.findByLabelText('Dana’s screen')).toBeTruthy()
  expect(screen.queryByLabelText('Dana’s camera')).toBeNull()
})
