import { View } from 'react-native'

// B68.52 — LiveKit's React Native SDK is native code and ships as ESM, which jest can't load: here it is what the app's
// screens and calls touch, doing nothing. A test of a call (call.test.ts) brings its own.

export const registerGlobals = () => undefined

export const AudioSession = {
  startAudioSession: async () => undefined,
  stopAudioSession: async () => undefined,
  selectAudioOutput: async (_: string) => undefined,
}

export class RNKeyProvider {
  constructor(_: object) {}
  async setSharedKey(_key: Uint8Array, _index?: number) {}
  dispose() {}
}

export class RNE2EEManager {
  constructor(_provider: unknown, _dataChannel: boolean) {}
}

export const VideoView = (_: object) => <View />
