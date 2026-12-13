import { RNE2EEManager, RNKeyProvider } from '@livekit/react-native'
import type { E2EEOptions } from 'livekit-client'

import { CallKeys } from './call-keys'

// B68.50 — a call's end-to-end encryption on LiveKit's React Native SDK, keyed from the chat's MLS group (call-keys.ts):
// audio, video and data are encrypted on the phone with the call's key, which LiveKit's server never has.

/** A call's encryption: the Room's `encryption` option, its keys, and end() once the call is over. */
export type CallEncryption = { encryption: E2EEOptions; keys: CallKeys; end(): void }

/** Encryption for the call callId in the chat group, its key already set. Rejects when this phone isn't in the chat:
 * then the call doesn't start. onLost runs if the phone leaves the chat during the call. */
export async function encryptCall(group: string, callId: string, onLost: () => void = () => {}): Promise<CallEncryption> {
  // The key is the chat's, never LiveKit's ratchet: no ratcheting, and one key shared by the call's members.
  const keyProvider = new RNKeyProvider({ sharedKey: true, ratchetWindowSize: 0 })
  const keys = new CallKeys(group, callId, keyProvider, onLost)
  try {
    await keys.start()
  } catch {
    keyProvider.dispose()
    throw new Error('This call can’t be encrypted on this phone, so it didn’t start.')
  }
  return {
    encryption: { e2eeManager: new RNE2EEManager(keyProvider, true) },
    keys,
    end: () => {
      keys.stop()
      keyProvider.dispose()
    },
  }
}
