import { act, fireEvent, render, screen, within } from '@testing-library/react-native'

import type { ChatCallJoin, ChatGroupDevice } from '@talyvor/bff-client'
import type { CallEvent, TalyvorCallsNative } from '../../modules/talyvor-calls'
import CallScreen from '../app/call'
import GroupChatScreen from '../app/groups/[id]'
import { callFullText, currentCall, GROUP_CALL_MAX, GROUP_CALL_VIDEO_MAX, joinGroupCall, placeGroupCall, videoCappedText } from '../call'
import { chatEpochMoved } from '../call-keys'
import { CallRinger } from '../call-ring'
import type { GroupView } from '../group-chat'

// B68.83 — a call in a group: the Call button and "Call in progress" with Join on the group's screen, the call keyed from
// the group's MLS exporter at each epoch (the real call-encryption.ts and call-keys.ts, over a stand-in exporter), the
// caps, and an agent's device never heard, shown or counted. LiveKit's Room is a stand-in whose people publish their
// tracks and are heard only once the phone subscribes; Lens is a stand-in client recording what the phone asked.

jest.setTimeout(60_000)

const b64 = (s: string) => Buffer.from(s).toString('base64url')
const GROUP = 'Z3JvdXA6dHJpcA' // base64url of group:trip

/** The group's MLS state on this phone: its epoch, and whether this phone is still in it. */
const mockChat = { epoch: 1, member: true }
jest.mock('../../modules/talyvor-mls', () => {
  const actual = jest.requireActual('../../modules/talyvor-mls')
  const bytes = (b: string) => Buffer.from(b, 'base64url')
  const b64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64url')
  return {
    __esModule: true,
    Op: actual.Op,
    default: {
      call: async (op: number, args: string[]): Promise<string[]> => {
        if (op === actual.Op.trust) return [args[0]!]
        if (!mockChat.member) throw new Error('not a member of the group')
        if (op === actual.Op.epoch) {
          const out = Buffer.alloc(8)
          out.writeBigUInt64BE(BigInt(mockChat.epoch))
          return [b64(out)]
        }
        if (op === actual.Op.exportSecret) {
          const [group, label, context, length] = args.map(bytes)
          const secret = jest.requireActual<typeof import('crypto')>('crypto').createHash('sha256').update(`${group}|${mockChat.epoch}|${label}|${context}`).digest()
          return [b64(secret.subarray(0, length!.readUInt32BE()))]
        }
        throw new Error(`op ${op} is not played here`)
      },
    },
  }
})

/** What happened on the phone, in order, and the rooms it joined. */
const mockLog: string[] = []
type MockPub = { kind: string; isSubscribed: boolean; isMuted: boolean; videoTrack: object; setSubscribed(on: boolean): void }
type MockRemote = { identity: string; trackPublications: Map<string, MockPub>; getTrackPublication(source: string): MockPub | undefined }
type MockRoom = { connectedWith: unknown; localParticipant: { allowed: string[] | 'all' }; remoteParticipants: Map<string, MockRemote>; join(identity: string, sources?: string[]): MockRemote; leave(identity: string): void }
const mockLiveKit = { rooms: [] as MockRoom[], keys: [] as string[], already: [] as string[] }
jest.mock('livekit-client', () => {
  const actual = jest.requireActual('livekit-client')
  const { EventEmitter: MockEmitter } = jest.requireActual('events')
  const remote = (identity: string, sources: string[]) => {
    const pubs = new Map(
      sources.map((source) => {
        const pub = { kind: source === 'microphone' ? 'audio' : 'video', isSubscribed: false, isMuted: false, videoTrack: { source, identity }, setSubscribed: (on: boolean) => void (pub.isSubscribed = on) }
        return [source, pub] as const
      }),
    )
    return { identity, trackPublications: pubs, getTrackPublication: (s: string) => pubs.get(s) }
  }
  class Local {
    identity = 'dev_me'
    pubs = new Map<string, { isMuted: boolean; videoTrack: object }>()
    setMicrophoneEnabled = jest.fn(async (on: boolean) => void mockLog.push(`microphone ${on ? 'on' : 'off'}`))
    setCameraEnabled = jest.fn(async (on: boolean) => {
      mockLog.push(`camera ${on ? 'on' : 'off'}`)
      if (on) this.pubs.set('camera', { isMuted: false, videoTrack: {} })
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
    /** Who LiveKit lets subscribe to this phone's tracks. */
    allowed: string[] | 'all' = 'all'
    setTrackSubscriptionPermissions(all: boolean, who: { participantIdentity: string; allowAll: boolean }[] = []) {
      this.allowed = all ? 'all' : who.filter((w) => w.allowAll).map((w) => w.participantIdentity)
    }
  }
  class Room extends MockEmitter {
    isE2EEEnabled = false
    localParticipant = new Local()
    remoteParticipants = new Map<string, ReturnType<typeof remote>>()
    connectedWith: unknown
    constructor(readonly mockOptions: { encryption?: unknown }) {
      super()
      mockLiveKit.rooms.push(this as unknown as MockRoom)
    }
    setE2EEEnabled = async () => undefined
    connect = async (_url: string, _token: string, opts?: unknown) => {
      this.connectedWith = opts
      // Who was in the call's room before this phone came in.
      for (const id of mockLiveKit.already) this.remoteParticipants.set(id, remote(id, ['microphone', 'camera']))
      this.isE2EEEnabled = true
      this.emit(actual.RoomEvent.ParticipantEncryptionStatusChanged, true, this.localParticipant)
    }
    disconnect = async () => void mockLog.push('left the room')
    join(identity: string, sources = ['microphone', 'camera']) {
      const p = remote(identity, sources)
      this.remoteParticipants.set(identity, p)
      this.emit(actual.RoomEvent.ParticipantConnected, p)
      return p
    }
    leave(identity: string) {
      const p = this.remoteParticipants.get(identity)
      this.remoteParticipants.delete(identity)
      this.emit(actual.RoomEvent.ParticipantDisconnected, p)
    }
  }
  return { RoomEvent: actual.RoomEvent, Track: { Source: { Camera: 'camera', ScreenShare: 'screen_share' }, Kind: { Audio: 'audio', Video: 'video' } }, Room }
})
jest.mock('@livekit/react-native', () => ({
  registerGlobals: () => undefined,
  AudioSession: { startAudioSession: async () => undefined, stopAudioSession: async () => undefined, selectAudioOutput: async () => undefined },
  VideoView: () => null,
  RNKeyProvider: class {
    async setSharedKey(key: Uint8Array) {
      mockLiveKit.keys.push(Buffer.from(key).toString('hex'))
    }
    dispose() {}
  },
  RNE2EEManager: class {},
}))
jest.mock('@livekit/react-native-webrtc', () => ({ ScreenCapturePickerView: () => null }))
const mockNative = { ended: [] as string[] }
jest.mock('../../modules/talyvor-calls', () => ({
  __esModule: true,
  default: { endCall: async (call: string) => void mockNative.ended.push(call), addListener: () => ({ remove: () => undefined }), takeCallEvents: async () => [], voipToken: async () => null },
}))
jest.mock('../chat-device', () => ({ ...jest.requireActual('../chat-device'), thisChatDevice: async () => 'dev_me' }))
jest.mock('../person-chat', () => ({ ...jest.requireActual('../person-chat'), chatsOnThisPhone: () => true, personChatGroups: async () => [] }))
const mockGroup = { view: null as GroupView | null }
jest.mock('../group-chat', () => ({
  ...jest.requireActual('../group-chat'),
  openGroupChat: async () => mockGroup.view,
  markGroupRead: async () => undefined,
  groupSummaries: async () => [{ group: 'Z3JvdXA6dHJpcA', name: 'Lisbon trip', last: null, unread: 0 }],
}))
const mockRouter = { pushed: [] as string[] }
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'Z3JvdXA6dHJpcA' }),
  router: { push: (to: string) => void mockRouter.pushed.push(to), back: () => undefined, canGoBack: () => true, replace: () => undefined },
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('expo-audio', () => ({ createAudioPlayer: () => ({ play: () => undefined, remove: () => undefined }) }))
const mockSession = { client: null as unknown }
jest.mock('../session', () => ({ useSession: () => ({ client: mockSession.client, peg: 0.1, signedIn: true }), storedSessionClient: async () => mockSession.client }))

const people = (n: number) => Array.from({ length: n }, (_, i) => `dev_p${i + 1}`)
/** The group's devices as Lens lists them: this phone, Dana's and Sam's, forty more people's, Juno the agent (named as one
 * by Lens), and a device Lens gives a person to whose own credential says it is an AI agent. */
const devices: ChatGroupDevice[] = [
  { device_id: 'dev_me', person: 'cp_me', credential: b64('me'), signature_key: 'k' },
  { device_id: 'dev_dana', person: 'cp_dana', credential: b64('dana'), signature_key: 'k' },
  { device_id: 'dev_sam', person: 'cp_sam', credential: b64('sam'), signature_key: 'k' },
  ...people(40).map((d) => ({ device_id: d, person: `cp_${d.slice(4)}`, credential: b64(d), signature_key: 'k' })),
  { device_id: 'dev_juno', person: null, agent: { id: 'agt_juno', name: 'Juno', label: 'AI agent', owner: 'cp_me', owner_name: 'Me' }, credential: b64('juno'), signature_key: 'k' },
  { device_id: 'dev_sly', person: 'cp_sly', credential: b64(JSON.stringify({ label: 'AI agent', agent: 'agt_sly', name: 'Sly', owner: 'cp_x', owner_name: 'X' })), signature_key: 'k' },
]
const call = (id: string) => ({ call_id: id, started_at: new Date().toISOString(), ended_at: null as string | null, answered: false })
const joined = (id: string): ChatCallJoin => ({ call: call(id), url: 'wss://calls.talyvor.test', token: 'livekit-token', expires_at: new Date().toISOString() })

function lens() {
  return {
    startChatCall: jest.fn(async () => joined('call_g')),
    joinChatCall: jest.fn(async (_d: string, id: string) => joined(id)),
    endChatCall: jest.fn(async () => call('call_g')),
    chatGroupDevices: jest.fn(async () => devices),
    chatGroupCalls: jest.fn(async () => [] as ReturnType<typeof call>[]),
    chatGroup: jest.fn(async () => ({ people: [{ person: 'cp_dana', name: 'Dana Reyes', role: 'member', since: '' }] })),
    chatContacts: jest.fn(async () => ({ contacts: [] })),
    capabilities: async () => ({ capabilities: [] }),
    book: async () => ({ agents: [] }),
  }
}
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
}
const room = () => mockLiveKit.rooms.at(-1)!
const heard = (p: MockRemote) => [...p.trackPublications.entries()].filter(([, pub]) => pub.isSubscribed).map(([s]) => s)

async function place(kind: 'voice' | 'video' = 'voice') {
  const client = lens()
  mockSession.client = client
  const s = placeGroupCall(async () => client as never, GROUP, kind)
  await flush()
  return { s, client }
}

beforeEach(async () => {
  await currentCall()?.end()
  mockChat.epoch = 1
  mockChat.member = true
  mockLog.length = 0
  mockLiveKit.rooms = []
  mockLiveKit.keys = []
  mockLiveKit.already = []
  mockNative.ended = []
  mockRouter.pushed = []
})

test('a group call’s key is the group’s MLS exporter’s for the call, and moves to the next one at each new epoch', async () => {
  const { s, client } = await place()
  expect(client.startChatCall).toHaveBeenCalledWith('dev_me', GROUP)
  expect(s.view.encrypted).toBe(true)
  const derive = (epoch: number) =>
    jest.requireActual<typeof import('crypto')>('crypto').createHash('sha256').update(`group:trip|${epoch}|talyvor call|call_g`).digest().subarray(0, 32).toString('hex')
  expect(mockLiveKit.keys).toEqual([derive(1)])

  // Someone joins the group during the call: a Commit moves its epoch, and the call switches to the next key.
  mockChat.epoch = 2
  chatEpochMoved(GROUP)
  await flush()
  expect(mockLiveKit.keys).toEqual([derive(1), derive(2)])

  // This phone is removed from the group: it can't derive the next key, so the call ends for it.
  mockChat.member = false
  mockChat.epoch = 3
  chatEpochMoved(GROUP)
  await flush()
  expect(s.view).toMatchObject({ ended: true, error: 'This phone left the chat, so the call ended.' })
  expect(mockLiveKit.keys).toHaveLength(2)
})

test('an agent never joins a call: its device is not heard, shown or counted, nor is anyone outside the group', async () => {
  const { s, client } = await place()
  // Nothing in the room is heard until the phone knows whose it is, and only the group's people may hear this phone.
  expect(room().connectedWith).toEqual({ autoSubscribe: false })
  expect(room().localParticipant.allowed).toEqual(['dev_me', 'dev_dana', 'dev_sam', ...people(40)])

  const juno = room().join('dev_juno')
  const sly = room().join('dev_sly')
  const stranger = room().join('dev_stranger', ['microphone'])
  await flush()
  for (const p of [juno, sly, stranger]) expect(heard(p)).toEqual([])
  expect(s.view.tiles).toEqual([])
  // An agent answering is no one answering: the call still rings.
  expect(s.view.since).toBeNull()
  // The stranger's device was looked for in the group again, and isn't there.
  expect(client.chatGroupDevices).toHaveBeenCalledTimes(2)

  const dana = room().join('dev_dana')
  await flush()
  expect(heard(dana)).toEqual(['microphone', 'camera'])
  expect(s.view.tiles.map((t) => t.person)).toEqual(['cp_dana'])
  expect(s.view.since).not.toBeNull()
  for (const p of [juno, sly, stranger]) expect(heard(p)).toEqual([])
})

test(`the caps: video while the call has up to ${GROUP_CALL_VIDEO_MAX} people, and up to ${GROUP_CALL_MAX} people in a call`, async () => {
  const { s } = await place('video')
  expect(mockLog).toEqual(['microphone on', 'camera on'])
  const eight = people(GROUP_CALL_VIDEO_MAX - 1).map((d) => room().join(d))
  await flush()
  expect(s.view).toMatchObject({ videoCapped: false, camera: true })
  for (const p of eight) expect(heard(p)).toEqual(['microphone', 'camera'])
  // Agents don't count: Juno joining leaves the call on video.
  room().join('dev_juno')
  await flush()
  expect(s.view.videoCapped).toBe(false)

  // The ninth person: the call is voice alone. This phone's camera goes off and nobody's video is heard.
  mockLog.length = 0
  room().join(`dev_p${GROUP_CALL_VIDEO_MAX}`)
  await flush()
  expect(s.view).toMatchObject({ videoCapped: true, camera: false, mine: null })
  expect(mockLog).toEqual(['camera off'])
  for (const p of eight) expect(heard(p)).toEqual(['microphone'])
  await s.camera()
  await s.share()
  expect(mockLog).toEqual(['camera off'])
  await s.end()

  // A call that already has 32 people: this phone comes in, sees it's full and leaves, and the call goes on for them.
  mockLiveKit.already = people(GROUP_CALL_MAX)
  const { s: late, client } = await place()
  expect(late.view).toMatchObject({ ended: true, error: callFullText })
  expect(mockLog).not.toContain('microphone on')
  expect(client.endChatCall).not.toHaveBeenCalled()
})

test('a call between more than two goes on when one person leaves, and End leaves it without ending it for the others', async () => {
  const { s, client } = await place()
  room().join('dev_dana')
  room().join('dev_sam')
  await flush()
  room().leave('dev_dana')
  await flush()
  expect(s.view.ended).toBe(false)
  expect(s.view.tiles.map((t) => t.person)).toEqual(['cp_sam'])

  await s.end()
  expect(mockLog.at(-1)).toBe('left the room')
  // Gone from the phone's own call screen, and still on at Lens for Sam.
  expect(mockNative.ended).toEqual(['call_g'])
  expect(client.endChatCall).not.toHaveBeenCalled()

  // The last one to leave ends it at Lens.
  const { s: alone, client: last } = await place()
  room().join('dev_dana')
  await flush()
  room().leave('dev_dana')
  await flush()
  expect(alone.view.ended).toBe(true)
  expect(last.endChatCall).toHaveBeenCalledWith('dev_me', 'call_g')
})

test('a group’s ringing call is named by the group, and declining it ends it for this phone alone', async () => {
  const client = lens()
  client.chatGroupCalls.mockResolvedValue([call('call_r')])
  let listener: (() => void) | null = null
  const queue: CallEvent[] = []
  const named: string[] = []
  const native = {
    takeCallEvents: async () => queue.splice(0),
    voipToken: async () => null,
    nameCall: async (_c: string, name: string) => void named.push(name),
    endCall: async () => undefined,
    addListener: (_: 'onCallEvent', l: () => void) => ((listener = l), { remove: () => void (listener = null) }),
  } as unknown as TalyvorCallsNative
  const ringer = new CallRinger(native, async () => client as never, 'ios')
  const stop = ringer.start()
  queue.push({ type: 'ring', call: 'call_r' })
  listener!()
  await flush()
  expect(named).toEqual(['Lisbon trip'])
  queue.push({ type: 'end', call: 'call_r', reason: 'declined' })
  listener!()
  await flush()
  expect(client.endChatCall).not.toHaveBeenCalled()
  stop()
})

test('a group call draws the group’s name and a grid of tiles, You first, then each of the group’s people in it; no agent', async () => {
  const client = lens()
  mockSession.client = client
  joinGroupCall(async () => client as never, GROUP, 'call_on')
  await flush()
  await render(<CallScreen />)
  await act(async () => {
    room().join('dev_dana')
    room().join('dev_juno')
    await flush()
  })
  expect(await screen.findByText('Lisbon trip')).toBeTruthy()
  const tiles = within(screen.getByTestId('call-grid')).getAllByTestId('call-tile')
  expect(tiles.map((t) => t.props.accessibilityLabel)).toEqual(['You', 'Dana’s camera'])
  expect(screen.queryByText(videoCappedText)).toBeNull()

  // Past 8 people, Video and Share screen go, and a line says why.
  await act(async () => {
    for (const d of people(GROUP_CALL_VIDEO_MAX)) room().join(d)
    await flush()
  })
  expect(screen.getByText(videoCappedText)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Video' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull()
})

// B57.275 — in Pocket: each tile is the call's own tile (.vid), at half the width: the account's two colours, the person's
// first name in the call's caption (.cap) and, with no camera, their initials on the call's glass with its line (.av.xl).
test('in Pocket, a group call’s tile is the call’s tile: its two colours, its caption, initials on its glass', async () => {
  const client = lens()
  mockSession.client = client
  joinGroupCall(async () => client as never, GROUP, 'call_on')
  await flush()
  await render(<CallScreen />)
  await act(async () => {
    room().join('dev_dana', ['microphone'])
    await flush()
  })
  const [, dana] = within(screen.getByTestId('call-grid')).getAllByTestId('call-tile')
  const tile = within(dana!)
  expect(tile.getByTestId('call-video-wash')).toBeTruthy()
  expect(tile.getByTestId('call-cap')).toHaveStyle({ left: 14, bottom: 12, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999 })
  expect(tile.getByText('Dana')).toHaveStyle({ fontSize: 12.5, color: '#FFFFFF' })
  expect(tile.getByTestId('call-face')).toHaveStyle({ boxShadow: 'inset 0 0 0 1px #E4E6EB' })
  expect(tile.getByText('DR')).toBeTruthy()
  await currentCall()?.end()
})

test('Call in a group rings everyone; others see "Call in progress" with Join, which joins it', async () => {
  const client = lens()
  mockSession.client = client
  mockGroup.view = {
    group: GROUP,
    name: 'Lisbon trip',
    people: [
      { person: 'cp_me', role: 'admin', you: true, since: '' },
      { person: 'cp_dana', role: 'member', since: '' },
      { agent: { id: 'agt_juno', name: 'Juno', label: 'AI agent', owner: 'cp_me', owner_name: 'Me' }, person: null, role: 'member', since: '' },
    ],
    you: { person: 'cp_me', role: 'admin', you: true, since: '' },
    who: {},
    names: {},
    lines: [],
    unread: 0,
  }
  const view = await render(<GroupChatScreen />)
  await fireEvent.press(await screen.findByRole('button', { name: 'Call Lisbon trip' }))
  const sheet = within(await screen.findByTestId('gchat-call'))
  expect(sheet.getByText('Video call')).toBeTruthy()
  expect(sheet.getByText('A call rings on everyone’s phone in the group.')).toBeTruthy()
  await fireEvent.press(sheet.getByText('Voice call'))
  await act(flush)
  expect(client.startChatCall).toHaveBeenCalledWith('dev_me', GROUP)
  expect(mockRouter.pushed).toEqual(['/call'])
  await currentCall()?.end()
  view.unmount()

  // Dana's phone: a call rings or is on in the group, so the header has no Call and the thread says so, with Join.
  client.chatGroupCalls.mockResolvedValue([{ ...call('call_on'), answered: true }, { ...call('call_old'), ended_at: new Date().toISOString() }])
  mockRouter.pushed = []
  const again = await render(<GroupChatScreen />)
  const line = await screen.findByTestId('gchat-call-line')
  expect(within(line).getByText('Call in progress')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Call Lisbon trip' })).toBeNull()
  await fireEvent.press(within(line).getByRole('button', { name: 'Join' }))
  await act(flush)
  expect(client.joinChatCall).toHaveBeenCalledWith('dev_me', 'call_on')
  expect(mockRouter.pushed).toEqual(['/call'])
  again.unmount()
  await currentCall()?.end()
})
