import TalyvorMls, { Op } from '../modules/talyvor-mls'
import { fromBase64url, toBase64url } from './keys'

// B68.50 — each call's media key comes from the chat's MLS group: the exporter (native/mls, CALL_KEY_LABEL) under
// "talyvor call", with the call id as its context, 32 bytes. Only a member device of the chat can derive it, so a device
// that isn't one hears and sees nothing even with a LiveKit token. The key goes from the native module to LiveKit's key
// provider on this phone and nowhere else: never to Lens, never to LiveKit's server, never to a log. When the chat's
// epoch changes during a call (someone joins or leaves), the next key is derived and the call switches to it.

/** The exporter label every Talyvor call key is derived under (native/mls's CALL_KEY_LABEL). */
export const callKeyLabel = 'talyvor call'
/** A call key's length in bytes. */
export const callKeyBytes = 32

const utf8 = (s: string) => toBase64url(new TextEncoder().encode(s))
const u32 = (n: number) => toBase64url(new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]))
const epochOf = (b: string) => Number(new DataView(fromBase64url(b).buffer).getBigUint64(0))

function mls() {
  if (!TalyvorMls) throw new Error('Calls need the Talyvor app on a phone.')
  return TalyvorMls
}

/** The chat's epoch on this phone. */
export async function chatEpoch(group: string): Promise<number> {
  const [epoch] = await mls().call(Op.epoch, [group])
  return epochOf(epoch)
}

/** The media key of the call callId in the chat group, at the chat's current epoch. Refused when this phone isn't in it. */
export async function callKey(group: string, callId: string): Promise<Uint8Array> {
  const [secret] = await mls().call(Op.exportSecret, [group, utf8(callKeyLabel), utf8(callId), u32(callKeyBytes)])
  return fromBase64url(secret)
}

/** What a call's keys are given to: LiveKit's RNKeyProvider on the phone. */
export type CallKeyProvider = { setSharedKey(key: Uint8Array, keyIndex?: number): Promise<void> }

const watching = new Map<string, Set<() => void>>()

/** Tells the calls in the chat group that its epoch may have moved: a Commit was read or merged. */
export function chatEpochMoved(group: string) {
  for (const f of watching.get(group) ?? []) f()
}

/** One call's keys: derived for the chat's epoch when the call starts, and again at each new epoch while it lasts. */
export class CallKeys {
  private epoch: number | null = null
  private queue: Promise<void> = Promise.resolve()
  private stopped = false
  private unwatch = () => {}

  /** onLost runs once this phone can no longer derive the key (it left the chat, or its keys went): the call ends. */
  constructor(
    readonly group: string,
    readonly callId: string,
    private readonly provider: CallKeyProvider,
    private readonly onLost: () => void = () => {},
  ) {}

  /** Gives the provider the key for the chat's current epoch, and from then on the next one at each new epoch. Rejects
   * when this phone can't derive it: then the call doesn't start. */
  async start(): Promise<void> {
    await this.next()
    const moved = () => void this.next().catch(() => this.lose())
    const set = watching.get(this.group) ?? new Set()
    watching.set(this.group, set.add(moved))
    this.unwatch = () => {
      set.delete(moved)
      if (!set.size) watching.delete(this.group)
    }
  }

  /** Resolves once the call has the key of the latest epoch this phone heard of. */
  ready(): Promise<void> {
    return this.queue
  }

  /** Stops switching keys. */
  stop() {
    this.stopped = true
    this.unwatch()
  }

  private lose() {
    if (this.stopped) return
    this.stop()
    this.onLost()
  }

  /** One at a time: derives the key when the epoch moved and switches the call to it. LiveKit keeps one shared key, so
   * the old one is gone at once and a member who left hears nothing from here on. */
  private next(): Promise<void> {
    const run = this.queue.then(async () => {
      if (this.stopped) return
      const epoch = await chatEpoch(this.group)
      if (epoch === this.epoch) return
      await this.provider.setSharedKey(await callKey(this.group, this.callId), 0)
      this.epoch = epoch
    })
    this.queue = run.catch(() => {})
    return run
  }
}
