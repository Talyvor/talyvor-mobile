import { requireOptionalNativeModule } from 'expo'

/**
 * B68.28 — TalyvorMls: this phone's one Talyvor Chat device, on native/mls (OpenMLS, RFC 9420 suite 1). Its private keys
 * and groups are sealed under a key the Secure Enclave or Keychain (iPhone) or the Android Keystore holds, usable only
 * while the phone is unlocked; they never reach JavaScript. Every byte string is base64url. A refusal rejects with code
 * ERR_TALYVOR_MLS and words that carry no key, message or member.
 */
export interface ChatDeviceKeys {
  /** The identity the device's credential names. */
  identity: string
  /** The Ed25519 public key Lens registers. */
  signatureKey: string
  /** The MLS basic credential, as serialised. */
  credential: string
}

export interface TalyvorMlsNative {
  /** This phone's device from its key store, or null when it has none yet. */
  open(): Promise<ChatDeviceKeys | null>
  /** A new device named identity, replacing any this phone had. */
  create(identity: string): Promise<ChatDeviceKeys>
  /** One of native/mls/src/ffi.rs's operations (Op); answers its list. Loading and saving the state are refused. */
  call(op: number, args: string[]): Promise<string[]>
  /** Forgets this phone's device and its keys. */
  erase(): Promise<void>
}

/** native/mls/src/ffi.rs's operations the app asks for, with what each takes and answers. */
export const Op = {
  /** [count, 4 bytes] → one-time key packages */
  keyPackages: 5,
  /** [] → [last-resort key package] */
  lastResortKeyPackage: 6,
  /** [credential, signature key] → [identity]: a device Lens vouches for */
  trust: 7,
  /** [identity] → [] */
  forget: 8,
  /** [] → [group id] */
  createGroup: 9,
  /** [group id, key package…] → [commit, welcome] */
  addMembers: 10,
  /** [group id, identity…] → [commit] or [commit, welcome] */
  removeMembers: 11,
  /** [group id] → [epoch, 8 bytes] */
  mergePendingCommit: 12,
  /** [group id] → [] */
  discardPendingCommit: 13,
  /** [welcome] → [group id] */
  join: 14,
  /** [group id, plaintext] → [message] */
  encrypt: 15,
  /** [message] → ['application', sender, plaintext] | ['commit', epoch, removed me, sender, added, removed] | ['own_commit', epoch] | ['own'] | ['leaving', sender] */
  receive: 16,
  /** [group id, label, context, length 4 bytes] → [secret] */
  exportSecret: 17,
  /** [group id] → identities */
  members: 18,
  /** [group id] → [epoch, 8 bytes] */
  epoch: 19,
  /** [challenge, new device's signature key] → [signature]: B68.29, this device approves a new one of the person's */
  approveDevice: 20,
  /** [recovery code] → []: what backups are sealed under, kept with the keys */
  setBackupSecret: 21,
  /** [history] → [sealed backup] */
  sealBackup: 22,
  /** [recovery code, sealed backup] → [history]; a wrong code opens nothing */
  openBackup: 23,
  /** [handle, fingerprint 32 bytes] → [signature]: B68.32, this device signs its person's code */
  signCode: 24,
  /** [signature key, handle, fingerprint, signature] → [1 byte, 1 when that device signed it] */
  verifyCode: 25,
  /** [challenge, device id] → [signature]: B50.74, this device opens a session with Lens for its calls */
  signSession: 26,
  /** [group id] → [proposal]: B68.86, this device's Remove of itself, for another member to commit */
  leave: 27,
  /** [group id] → []: B68.86, the group's keys and state are forgotten on this phone */
  forgetGroup: 28,
  /** [group id] → [commit]: B68.86, the asks to leave this phone read, committed (pending as addMembers) */
  commitLeaves: 29,
  /** [pairing id, the computer's signature key] → [signature]: B68.59, this device links a computer (Lens B68.55) */
  linkWeb: 30,
  /** [request id, site id, redirect address] → [signature]: B68.59, this device signs its person in to a site (Lens B68.58) */
  signIn: 31,
} as const

/** null where the app runs without it: the web and Expo Go. */
export default requireOptionalNativeModule<TalyvorMlsNative>('TalyvorMls')
