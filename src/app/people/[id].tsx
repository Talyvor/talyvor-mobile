import { BffError, refusalText } from '@talyvor/bff-client'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import * as ImagePicker from 'expo-image-picker'
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio'
import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'

import { REPLY_POLL_MS } from '@/components/agent-thread'
import { BottomSheet } from '@/components/pay-sheet'
import { checkKeptCode, keysChecked, mismatchText } from '@/chat-code'
import { PersonComposer, PersonHeader, PersonThread } from '@/components/person-thread'
import { Body, Button, LoadState, Note, Screen } from '@/components/ui'
import { chatDeviceOn, chatsOnThisPhone, type Line, markPersonChatRead, openPersonChat, sendMedia, sendWords } from '@/person-chat'
import { useSession } from '@/session'
import { useTheme } from '@/theme'

// B68.30 — a chat with a person (CHAT-DESIGN.md section 8, screen 4), opened by their Lens id (cp_…): their name and
// "Identity checked" from the person's contacts, the chat read on the phone every few seconds while it is open, and
// words, photos, files and voice notes encrypted on the phone before anything leaves it. Opening it marks it read.

/** A voice note shorter than this was a tap, not a note, and is not sent. */
const SHORTEST_NOTE_MS = 600

const notSent = (err: unknown) => (err instanceof BffError ? refusalText(err) : err instanceof Error ? err.message : 'Not sent. Check your connection and try again.')

export default function PersonChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { client } = useSession()
  const { c } = useTheme()
  // Who they are comes from Lens only, never from the address that opened the chat.
  const [who, setWho] = useState<{ name: string; checked: boolean; blocked?: boolean } | null>(null)
  // B68.32 — their keys as a scan of their code checked them, and a code that no longer matches.
  const [keys, setKeys] = useState<'checked' | 'mismatch' | null>(null)
  const [state, setState] = useState<'phone' | 'off' | 'on' | null>(() => (chatsOnThisPhone() ? null : 'phone'))
  const [lines, setLines] = useState<Line[] | null>(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [adding, setAdding] = useState(false)
  const [recording, setRecording] = useState(false)
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY)
  const started = useRef(0)

  useEffect(() => {
    // Their name and identity check as Lens holds them for this person's contacts.
    void client
      .chatContacts()
      .then((c) => {
        const p = (c.contacts ?? []).find((p) => p.id === id)
        const blocked = (c.blocked ?? []).find((p) => p.id === id)
        setWho(p ? { name: p.name || p.handle, checked: p.identity_checked } : blocked ? { name: blocked.name || blocked.handle, checked: false, blocked: true } : { name: '', checked: false })
        if (p && chatsOnThisPhone())
          void (async () => {
            const kept = await checkKeptCode(client, p)
            setKeys(kept === 'mismatch' ? 'mismatch' : (await keysChecked(client, p.id)) ? 'checked' : null)
          })().catch(() => undefined)
      })
      .catch(() => setWho({ name: '', checked: false }))
    if (chatsOnThisPhone()) void chatDeviceOn().then((on) => setState(on ? 'on' : 'off'))
  }, [client, id])

  const read = useCallback(async () => {
    try {
      const got = await openPersonChat(client, id)
      setLines(got.lines)
      setError('')
      if (got.unread) await markPersonChatRead(id)
    } catch (err) {
      setError(notSent(err).replace(/^Not sent\. /, ''))
    }
  }, [client, id])

  useEffect(() => {
    if (state !== 'on' || !who?.name || who.blocked) return
    const first = setTimeout(() => void read(), 0)
    const t = setInterval(() => void read(), REPLY_POLL_MS)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  }, [state, read, who])

  const run = async (work: () => Promise<Line>) => {
    setSending(true)
    setError('')
    try {
      const line = await work()
      setLines((l) => [...(l ?? []), line])
      return true
    } catch (err) {
      setError(notSent(err))
      return false
    } finally {
      setSending(false)
    }
  }

  const send = async () => {
    const words = text.trim()
    if (!words || sending) return
    if (await run(() => sendWords(client, id, words))) setText('')
  }

  const sendPhoto = async (camera: boolean) => {
    setAdding(false)
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return setError('Talyvor can’t use the camera. Allow it in Settings.')
    const got = camera ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 })
    const photo = got.canceled ? null : got.assets[0]
    if (!photo) return
    await run(async () => sendMedia(client, id, await new File(photo.uri).bytes(), { t: 'photo', width: photo.width, height: photo.height }))
  }

  const sendFile = async () => {
    setAdding(false)
    const got = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true })
    const file = got.canceled ? null : got.assets[0]
    if (!file) return
    await run(async () => sendMedia(client, id, await new File(file.uri).bytes(), { t: 'file', name: file.name, type: file.mimeType ?? '' }))
  }

  const holdStart = async () => {
    if (recording || sending) return
    if (!(await requestRecordingPermissionsAsync()).granted) return setError('Talyvor can’t use the microphone. Allow it in Settings.')
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
    await recorder.prepareToRecordAsync()
    recorder.record()
    started.current = Date.now()
    setRecording(true)
  }

  const holdEnd = async () => {
    if (!recording) return
    setRecording(false)
    const ms = Date.now() - started.current
    await recorder.stop()
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true })
    const uri = recorder.uri
    if (!uri || ms < SHORTEST_NOTE_MS) return
    await run(async () => sendMedia(client, id, await new File(uri).bytes(), { t: 'voice', ms }))
  }

  const name = who?.name || 'Chat'
  return (
    <Screen
      backdrop="calm"
      toEnd
      header={<PersonHeader name={name} checked={!!who?.checked} keys={keys === 'checked'} />}
      footer={
        state === 'on' && lines ? (
          <PersonComposer
            name={name}
            text={text}
            onText={setText}
            sending={sending}
            recording={recording}
            onSend={() => void send()}
            onAdd={() => setAdding(true)}
            onHoldStart={() => void holdStart()}
            onHoldEnd={() => void holdEnd()}
          />
        ) : undefined
      }>
      {who && !who.name ? <Body muted>You can chat with your contacts on Talyvor. This person is not one of them.</Body> : null}
      {keys === 'mismatch' ? (
        <Note icon="x" tone="warn" testID="pchat-keys-mismatch">
          {mismatchText(name)}
        </Note>
      ) : null}
      {who?.blocked ? <Body muted>You blocked {name}. Nothing they send reaches you.</Body> : null}
      {state === 'phone' ? <Body muted>Encrypted chats need the Talyvor app on a phone.</Body> : null}
      {state === 'off' ? (
        <View style={{ gap: 12 }}>
          <Body>Turn on encrypted chats on this phone. If you already chat on another phone, it approves this one.</Body>
          <Button primary label="Your devices" onPress={() => router.push('/settings/devices')} />
        </View>
      ) : null}
      <LoadState loading={state === 'on' && !lines && !error} error={null} />
      {lines ? <PersonThread client={client} name={name} lines={lines} /> : null}
      {error ? <Body style={{ color: c.danger }}>{error}</Body> : null}
      <BottomSheet visible={adding} onClose={() => setAdding(false)} edge={false} testID="pchat-add">
        <View style={{ gap: 10 }}>
          <Button label="Choose a photo" onPress={() => void sendPhoto(false)} />
          <Button label="Take a photo" onPress={() => void sendPhoto(true)} />
          <Button label="Choose a file" onPress={() => void sendFile()} />
          <Button label="Not now" variant="outline" onPress={() => setAdding(false)} />
        </View>
      </BottomSheet>
    </Screen>
  )
}
