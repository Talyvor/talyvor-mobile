// B68.52 — this phone's chat device in pocket-shots' web export (metro.config.js swaps it in for src/chat-device.ts): a
// check with `chatDevice` has one, whose session the shots BFF opens, since only the phone's own module signs. Every other
// export is the app's own. Only against the shots BFF.
import * as real from '../../src/chat-device'

if (process.env.EXPO_PUBLIC_BFF_URL !== 'https://bff.pocket-shots.invalid') throw new Error('the pocket-shots chat device loads only against the shots BFF')

export * from '../../src/chat-device'
export const thisChatDevice = async () => (globalThis.__POCKET_SHOTS_CHAT_DEVICE ? 'dev_pocket_shots' : real.thisChatDevice())
export const signChatDeviceSession = async (challenge, deviceId) => (globalThis.__POCKET_SHOTS_CHAT_DEVICE ? 'pocket-shots' : real.signChatDeviceSession(challenge, deviceId))
