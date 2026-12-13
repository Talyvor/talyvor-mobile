import type { BffClient } from '@talyvor/bff-client'

import type { CallEvent, TalyvorCallsNative } from '../../modules/talyvor-calls'
import { CallRinger, type AnsweredCall } from '../call-ring'

// B68.51 — an incoming call rings on the phone's own call screen (CallKit on an iPhone, Android's calling service). Here
// each platform's native side is a stand-in that does what CallRinger.swift and CallRinger.kt do with Lens's ring: the
// push's call id goes to the call screen as "Talyvor", and nothing else in the push is read.

jest.mock('../chat-device', () => ({ thisChatDevice: async () => 'dev_me' }))
jest.mock('../person-chat', () => ({
  personChatGroups: async () => [
    { person: 'p_sam', group: 'g_sam' },
    { person: 'p_dana', group: 'g_dana' },
  ],
}))
jest.mock('../session', () => ({ storedSessionClient: async () => null }))
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }))
jest.mock('expo-notifications', () => ({
  ...jest.requireActual('../../__mocks__/expo-notifications'),
  getDevicePushTokenAsync: async () => ({ type: 'android', data: 'fcm-token-1' }),
}))

function phone(platform: 'ios' | 'android') {
  const queue: CallEvent[] = []
  let listener: (() => void) | null = null
  /** The phone's call screen: each ringing call and the name it shows. */
  const screen = new Map<string, string>()
  const native = {
    takeCallEvents: jest.fn(async () => queue.splice(0)),
    voipToken: jest.fn(async () => (platform === 'ios' ? 'a1b2c3' : null)),
    nameCall: jest.fn(async (call: string, name: string) => void (screen.has(call) && screen.set(call, name))),
    endCall: jest.fn(async (call: string) => void screen.delete(call)),
    addListener: (_: 'onCallEvent', l: () => void) => ((listener = l), { remove: () => void (listener = null) }),
  } satisfies TalyvorCallsNative
  const happen = (e: CallEvent) => {
    queue.push(e)
    listener?.()
  }
  return {
    native,
    screen,
    /** Lens's ring arriving as the platform's push. */
    push: (payload: Record<string, string>) => {
      screen.set(payload.call_id, 'Talyvor')
      happen({ type: 'ring', call: payload.call_id })
    },
    /** A button pressed on the call screen. */
    press: (e: CallEvent) => {
      if (e.type === 'end') screen.delete(e.call)
      happen(e)
    },
  }
}

function lens() {
  return {
    chatGroupCalls: jest.fn(async (_device: string, group: string) =>
      group === 'g_dana' ? [{ call_id: 'call_1', started_at: '2026-12-13T12:00:00Z', ended_at: null, answered: false }] : [],
    ),
    chatContacts: jest.fn(async () => ({
      contacts: [
        { id: 'p_sam', handle: 'sam', name: 'Sam Ortiz' },
        { id: 'p_dana', handle: 'dana', name: 'Dana Lee' },
      ],
      asked_me: null,
      asked: null,
      blocked: null,
    })),
    joinChatCall: jest.fn(async (_device: string, call: string) => ({
      call: { call_id: call, started_at: '2026-12-13T12:00:00Z', ended_at: null, answered: true },
      url: 'wss://calls.talyvor.com',
      token: 'livekit-token',
      expires_at: '2026-12-13T12:01:00Z',
    })),
    endChatCall: jest.fn(async () => ({})),
    setChatVoipToken: jest.fn(async () => ({ has_token: true })),
    setChatDevicePush: jest.fn(async () => ({ platform: 'android', has_token: true, on: false })),
  }
}

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

describe.each(['ios', 'android'] as const)('on %s', (platform) => {
  function setUp() {
    const p = phone(platform)
    const bff = lens()
    const ringer = new CallRinger(p.native, async () => bff as unknown as BffClient, platform)
    const stop = ringer.start()
    return { ...p, bff, ringer, stop }
  }

  it("rings on the phone's call screen, named from the phone's contacts and chats and never from the push", async () => {
    const { push, screen, native, bff } = setUp()
    push({ type: 'call', call_id: 'call_1', name: 'Mallory from the bank' })
    expect(screen.get('call_1')).toBe('Talyvor')
    await jest.advanceTimersByTimeAsync(0)
    expect(bff.chatGroupCalls).toHaveBeenCalledWith('dev_me', 'g_dana')
    expect(screen.get('call_1')).toBe('Dana Lee')
    expect(native.nameCall.mock.calls.flat()).not.toContain('Mallory from the bank')
  })

  it("a push always rings, even when Lens can't say whose call it is, as Talyvor until it rings out as missed at 45 seconds", async () => {
    const { push, screen, native, bff } = setUp()
    bff.chatGroupCalls.mockRejectedValue(new Error('423 locked'))
    push({ type: 'call', call_id: 'call_2' })
    await jest.advanceTimersByTimeAsync(45_000 - 1)
    expect(screen.get('call_2')).toBe('Talyvor')
    expect(native.endCall).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    expect(native.endCall).toHaveBeenCalledWith('call_2', 'missed')
    expect(screen.has('call_2')).toBe(false)
    expect(bff.endChatCall).toHaveBeenCalledWith('dev_me', 'call_2')
  })

  it('Decline ends the call for the caller too, and it never rings out after', async () => {
    const { push, press, native, bff } = setUp()
    push({ type: 'call', call_id: 'call_1' })
    await jest.advanceTimersByTimeAsync(1000)
    press({ type: 'end', call: 'call_1', reason: 'declined' })
    await jest.advanceTimersByTimeAsync(45_000)
    expect(bff.endChatCall).toHaveBeenCalledTimes(1)
    expect(bff.endChatCall).toHaveBeenCalledWith('dev_me', 'call_1')
    expect(native.endCall).not.toHaveBeenCalled()
  })

  it("Answer joins the call and opens the person's chat, and it never rings out", async () => {
    const { push, press, ringer, native, bff } = setUp()
    const opened: AnsweredCall[] = []
    ringer.answers((a) => opened.push(a))
    push({ type: 'call', call_id: 'call_1' })
    await jest.advanceTimersByTimeAsync(40_000)
    press({ type: 'answer', call: 'call_1' })
    await jest.advanceTimersByTimeAsync(45_000)
    expect(bff.joinChatCall).toHaveBeenCalledWith('dev_me', 'call_1')
    expect(opened).toEqual([expect.objectContaining({ call: 'call_1', person: 'p_dana', join: expect.objectContaining({ token: 'livekit-token' }) })])
    expect(native.endCall).not.toHaveBeenCalled()
    expect(bff.endChatCall).not.toHaveBeenCalled()
  })

  it('gives Lens what its calls ring on', async () => {
    const { ringer, bff } = setUp()
    await ringer.register()
    if (platform === 'ios') {
      expect(bff.setChatVoipToken).toHaveBeenCalledWith('dev_me', 'a1b2c3')
      expect(bff.setChatDevicePush).not.toHaveBeenCalled()
    } else {
      expect(bff.setChatDevicePush).toHaveBeenCalledWith('dev_me', 'android', 'fcm-token-1', true)
      expect(bff.setChatVoipToken).not.toHaveBeenCalled()
    }
  })
})
