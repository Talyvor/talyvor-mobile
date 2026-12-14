import type { PlanBooking, PlanItem } from '@talyvor/bff-client'
import { aesDecryptAsync, aesEncryptAsync, AESEncryptionKey, AESSealedData, getRandomBytes } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'

import { fromBase64url, toBase64url } from './keys'

// B69.35 — a booked plan's tickets and booking codes, kept on this phone so they open without signal (talyvor-chat
// CHAT-DESIGN.md section 10, screen 18: "Kept on this phone. They open without signal."). Each plan's bookings and each
// ticket's file are sealed with AES-256-GCM under a key the phone's key store holds (expo-secure-store: the Keychain or
// the Android Keystore), as the chat history is (chat-store.ts). Nothing here is sent anywhere, logged or put in a crash
// report, and signing out forgets it all.

const STORE_KEY = 'talyvor.ticket-store-key'
const INDEX_FILE = 'talyvor-tickets.sealed'
const TICKET_FILE = 'talyvor-ticket-'

/** What the tickets screen draws for one plan, as it was last read from Lens. */
export interface KeptTickets {
  plan_id: string
  title: string
  agent: string
  /** the plan's booked items: when and where each one is */
  items: PlanItem[]
  bookings: PlanBooking[]
  kept_at: string
}

async function storeKey(): Promise<AESEncryptionKey> {
  let raw = await SecureStore.getItemAsync(STORE_KEY)
  if (!raw) {
    raw = toBase64url(getRandomBytes(32))
    await SecureStore.setItemAsync(STORE_KEY, raw)
  }
  return AESEncryptionKey.import(fromBase64url(raw))
}

async function openFile(name: string): Promise<Uint8Array | null> {
  try {
    const file = new File(Paths.document, name)
    if (!file.exists) return null
    return await aesDecryptAsync(AESSealedData.fromCombined(await file.bytes()), await storeKey())
  } catch {
    return null // sealed under a key the key store no longer holds, as after the app was put on again, or no files here
  }
}

async function sealFile(name: string, bytes: Uint8Array): Promise<void> {
  const sealed = await aesEncryptAsync(bytes, await storeKey())
  const file = new File(Paths.document, name)
  if (!file.exists) file.create()
  file.write(await sealed.combined())
}

/** A ticket's file name on the phone: its id, with nothing in it that could leave the documents folder. */
const ticketFileName = (ticketId: string) => `${TICKET_FILE}${ticketId.replace(/[^A-Za-z0-9_-]/g, '_')}.sealed`

async function readIndex(): Promise<Record<string, KeptTickets>> {
  const opened = await openFile(INDEX_FILE)
  if (!opened) return {}
  try {
    return JSON.parse(new TextDecoder().decode(opened)) as Record<string, KeptTickets>
  } catch {
    return {}
  }
}

/** Keeps a plan's tickets as Lens answered them now, over what was kept for it before. */
export async function keepTickets(kept: KeptTickets): Promise<void> {
  const index = await readIndex()
  index[kept.plan_id] = kept
  await sealFile(INDEX_FILE, new TextEncoder().encode(JSON.stringify(index)))
}

/** A plan's tickets as they were last kept, or null when this phone has none for it. */
export async function keptTickets(planId: string): Promise<KeptTickets | null> {
  return (await readIndex())[planId] ?? null
}

/** Keeps a ticket's file, sealed. */
export const keepTicketFile = (ticketId: string, bytes: Uint8Array) => sealFile(ticketFileName(ticketId), bytes)

/** A ticket's file as it was kept, or null. */
export const keptTicketFile = (ticketId: string) => openFile(ticketFileName(ticketId))

/** Whether a ticket's file is kept on this phone. */
export function ticketFileKept(ticketId: string): boolean {
  try {
    return new File(Paths.document, ticketFileName(ticketId)).exists
  } catch {
    return false
  }
}

/** Forgets every kept ticket and booking code, as on signing out. */
export async function eraseTickets(): Promise<void> {
  for (const f of new Directory(Paths.document).list()) if (f instanceof File && (f.name === INDEX_FILE || f.name.startsWith(TICKET_FILE))) f.delete()
  await SecureStore.deleteItemAsync(STORE_KEY)
}
