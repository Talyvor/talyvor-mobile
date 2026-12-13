import { aesDecryptAsync, aesEncryptAsync, AESEncryptionKey, AESSealedData, getRandomBytes } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'

import { fromBase64url, toBase64url } from './keys'

// B68.30 — the person chats as this phone opened them: their words, the keys of their photos, files and voice notes,
// and what was read. Lens deletes a message once every device fetched it, so the phone keeps the history itself, in one
// file sealed with AES-256-GCM under a key the phone's key store holds (expo-secure-store: the Keychain or the Android
// Keystore). Nothing here is ever sent anywhere but into the backup, which seals it again (B68.29).

/** The key the history file is sealed under, base64url. */
const STORE_KEY = 'talyvor.chat-store-key'
const FILE_NAME = 'talyvor-chats.sealed'
/** How the cache's opened photos, files and voice notes are named (person-chat.ts mediaFile). */
export const MEDIA_FILE = 'talyvor-media-'

async function storeKey(): Promise<AESEncryptionKey> {
  let raw = await SecureStore.getItemAsync(STORE_KEY)
  if (!raw) {
    raw = toBase64url(getRandomBytes(32))
    await SecureStore.setItemAsync(STORE_KEY, raw)
  }
  return AESEncryptionKey.import(fromBase64url(raw))
}

/** The history as it was last saved, or null when there is none (or it can't be opened, as after the app was put on
 * again and the key store was emptied). */
export async function loadChatStore(): Promise<string | null> {
  const file = new File(Paths.document, FILE_NAME)
  if (!file.exists) return null
  try {
    const opened = await aesDecryptAsync(AESSealedData.fromCombined(await file.bytes()), await storeKey())
    return new TextDecoder().decode(opened)
  } catch {
    return null
  }
}

/** Seals the history and writes it over the one before. */
export async function saveChatStore(json: string): Promise<void> {
  const sealed = await aesEncryptAsync(new TextEncoder().encode(json), await storeKey())
  const file = new File(Paths.document, FILE_NAME)
  if (!file.exists) file.create()
  file.write(await sealed.combined())
}

/** Forgets the history and every photo, file and voice note opened from it, as when this phone's chat device is
 * removed. */
export async function eraseChatStore(): Promise<void> {
  const file = new File(Paths.document, FILE_NAME)
  if (file.exists) file.delete()
  for (const f of new Directory(Paths.cache).list()) if (f instanceof File && f.name.startsWith(MEDIA_FILE)) f.delete()
  await SecureStore.deleteItemAsync(STORE_KEY)
}
