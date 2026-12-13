import { BffError, type ChatCall, type CurrencyAccount, formatMinor, type PersonPaymentRequest, refusalText } from '@talyvor/bff-client'
import * as Crypto from 'expo-crypto'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import * as ImagePicker from 'expo-image-picker'
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio'
import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'

import { useAccount } from '@/account'
import { type CallKind, personChatCalls, placeCall } from '@/call'
import { askStates, type PaidRecord, paymentRecords, payPersonSigned } from '@/chat-money'
import { REPLY_POLL_MS } from '@/components/agent-thread'
import { ChatMoneySheet, type MoneyStart } from '@/components/chat-money'
import { BottomSheet } from '@/components/pay-sheet'
import { checkKeptCode, keysChecked, mismatchText } from '@/chat-code'
import { firstName, PersonComposer, PersonHeader, PersonThread } from '@/components/person-thread'
import { Icon } from '@/components/icon'
import { Body, Button, LoadState, Note, Row, Screen } from '@/components/ui'
import { moneyMoved } from '@/effects'
import { forgetThisPhone, keyGone, keyGoneText, keysAvailable, phoneKey } from '@/keys'
import { type PlanRead, PLAN_READ_MS, readPlans } from '@/plan-live'
import { chatDeviceOn, chatsOnThisPhone, type Line, markPersonChatRead, openPersonChat, sendAsk, sendDecline, sendMedia, sendPaid, sendWords } from '@/person-chat'
import { outcome } from '@/sound'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// B68.30 — a chat with a person (CHAT-DESIGN.md section 8, screen 4), opened by their Lens id (cp_…): their name and
// "Identity checked" from the person's contacts, the chat read on the phone every few seconds while it is open, and
// words, photos, files and voice notes encrypted on the phone before anything leaves it. Opening it marks it read.

/** A voice note shorter than this was a tap, not a note, and is not sent. */
const SHORTEST_NOTE_MS = 600

const notSent = (err: unknown) => (err instanceof BffError ? refusalText(err) : err instanceof Error ? err.message : 'Not sent. Check your connection and try again.')

/** B57.267 — a Call sheet row's mark in its round 42 tile, as the reference's avIcon draws it. */
function CallMark({ kind }: { kind: CallKind }) {
  const { c } = useTheme()
  return (
    <View testID={`call-pick-${kind}`} style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      <Icon name={kind === 'voice' ? 'call' : 'video'} color={c.ink} />
    </View>
  )
}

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
  // B68.31 — money in the chat: the account a payment leaves (the first open company account, as pay-a-person offers
  // first), whether this phone signs, Lens's records of the payments the chat names, and the sheet.
  const { held } = useAccount(client)
  const [account, setAccount] = useState<CurrencyAccount | undefined>()
  const [canSign, setCanSign] = useState(false)
  const [records, setRecords] = useState<Record<string, PaidRecord>>({})
  const [money, setMoney] = useState<MoneyStart | 'choose'>(null)
  // B69.38 — Lens's read of each plan link the chat carries, by token.
  const [plans, setPlans] = useState<Record<string, PlanRead>>({})
  const payKey = useRef<{ for: string; key: string } | null>(null)
  // B68.52 — the chat's calls as Lens records them, for its "Missed call" lines, and the Call sheet.
  const [calls, setCalls] = useState<ChatCall[]>([])
  const [calling, setCalling] = useState(false)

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

  const readMoney = useCallback(() => {
    void client.moneyAccounts().then((a) => setAccount((a.accounts ?? []).find((x) => x.status === 'open' && x.purpose === 'company')), () => undefined)
    void phoneKey(client).then((k) => setCanSign(!!k?.here && keysAvailable()), () => setCanSign(false))
  }, [client])
  useEffect(() => readMoney(), [readMoney])

  // A payment line becomes a card once Lens's record of it is read; a line Lens has no record of stays text.
  const paidKeys = (lines ?? []).filter((l) => l.said.t === 'paid').map((l) => l.key).join(' ')
  useEffect(() => {
    if (!paidKeys || !lines) return
    void paymentRecords(client, lines).then(setRecords, () => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again only when the chat names another payment
  }, [client, paidKeys])

  // A plan line becomes its live card once Lens reads its link, and is read again while the chat is open, so it changes
  // when the plan changes. A link that could not be read just now keeps what it showed.
  const planTokens = [...new Set((lines ?? []).flatMap((l) => (l.said.t === 'plan' ? [l.said.token] : [])))].join(' ')
  useEffect(() => {
    if (!planTokens) return
    let on = true
    const again = () => void readPlans(client, planTokens.split(' ')).then((got) => on && setPlans((had) => ({ ...had, ...got })), () => undefined)
    again()
    const t = setInterval(again, PLAN_READ_MS)
    return () => {
      on = false
      clearInterval(t)
    }
  }, [client, planTokens])

  const read = useCallback(async () => {
    try {
      const got = await openPersonChat(client, id)
      setLines(got.lines)
      setError('')
      if (got.unread) await markPersonChatRead(id)
      void personChatCalls(client, id).then(setCalls, () => undefined)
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

  /** Send: today's pay-a-person, signed on this phone after Face ID, then the chat is told the payment's money entry.
   * One key per payment, kept for a retry of the same one so it is paid once. */
  const sendMoney = async (minor: number, currency: string, ask?: string): Promise<string | void> => {
    if (!account) return 'You have no open account to pay from.'
    const target = `${account.id} ${minor} ${ask ?? ''}`
    if (payKey.current?.for !== target) payKey.current = { for: target, key: Crypto.randomUUID() }
    const payment: PersonPaymentRequest = { to: id, amount_minor: minor, currency, account_id: account.id, note: '', idempotency_key: payKey.current.key }
    let paid
    try {
      paid = await payPersonSigned(client, payment, `Pay ${name} ${formatMinor(minor, currency)}`)
    } catch (err) {
      if (keyGone(err)) {
        await forgetThisPhone().catch(() => undefined)
        return keyGoneText
      }
      if (err instanceof BffError) outcome('refused')
      return err instanceof BffError ? refusalText(err) : 'Nothing was paid.'
    }
    if (!paid) {
      readMoney()
      return `Turn on Approve with Face ID on this phone first.`
    }
    payKey.current = null
    outcome('sent')
    moneyMoved('sent')
    setMoney(null)
    readMoney()
    if (!(await run(() => sendPaid(client, id, paid.id, ask)))) return
    setTimeout(() => void read(), 0)
  }

  const askMoney = async (minor: number, currency: string, note: string): Promise<string | void> => {
    if (await run(() => sendAsk(client, id, minor, currency, note))) setMoney(null)
    else return 'Not sent. Check your connection and try again.'
  }

  const decline = async (ask: string): Promise<string | void> => {
    if (await run(() => sendDecline(client, id, ask))) setMoney(null)
    else return 'Not sent. Check your connection and try again.'
  }

  const call = (kind: CallKind) => {
    setCalling(false)
    placeCall(async () => client, id, kind)
    router.push('/call')
  }

  const name = who?.name || 'Chat'
  const canCall = state === 'on' && !!lines && !!who?.name && !who.blocked
  return (
    <Screen
      backdrop="calm"
      toEnd
      header={<PersonHeader name={name} checked={!!who?.checked} keys={keys === 'checked'} onCall={canCall ? () => setCalling(true) : undefined} />}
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
            currency={account?.currency}
            onMoney={() => setMoney('choose')}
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
      {lines ? (
        <PersonThread
          client={client}
          name={name}
          lines={lines}
          records={records}
          asks={askStates(lines, records)}
          plans={plans}
          calls={calls}
          onPayAsk={(a) => setMoney({ kind: 'send', typed: account && a.currency === account.currency ? formatMinor(a.amount_minor, a.currency).replace(/[^0-9.]/g, '') : '', ask: a.id })}
        />
      ) : null}
      {error ? <Body style={{ color: c.danger }}>{error}</Body> : null}
      <ChatMoneySheet start={money} onClose={() => setMoney(null)} name={name} account={account} canSign={canSign} held={held} onSend={sendMoney} onAsk={askMoney} onDecline={decline} />
      <BottomSheet visible={calling} onClose={() => setCalling(false)} edge={false} testID="pchat-call">
        <View style={{ gap: 12 }}>
          <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
            Call {firstName(name)}
          </Text>
          <View style={{ borderRadius: 18, paddingHorizontal: 16, paddingVertical: 2, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
            <Row first left={<CallMark kind="voice" />} title="Voice call" sub="End-to-end encrypted" right={<Icon name="chev" color={c.ink3} />} onPress={() => call('voice')} />
            <Row left={<CallMark kind="video" />} title="Video call" sub="End-to-end encrypted" right={<Icon name="chev" color={c.ink3} />} onPress={() => call('video')} />
          </View>
          <Body muted>A call rings on the other phone’s own call screen.</Body>
        </View>
      </BottomSheet>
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
