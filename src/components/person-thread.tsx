import type { BffClient, ChatCall } from '@talyvor/bff-client'
import { createAudioPlayer, type AudioPlayer } from 'expo-audio'
import { Image } from 'expo-image'
import { router } from 'expo-router'
import * as Sharing from 'expo-sharing'
import { Fragment, useEffect, useRef, useState } from 'react'
import { type GestureResponderEvent, Pressable, Text, TextInput, View } from 'react-native'

import { callLineWords, endedCalls } from '../call'
import type { PaidRecord } from '../chat-money'
import { type Line, type MediaSaid, mediaFile } from '../person-chat'
import type { PlanRead } from '../plan-live'
import { fonts, useTheme } from '../theme'
import { clock, currencySign, DayPill, dayWords } from './agent-thread'
import { AskCard, PaidCard } from './chat-money'
import { LivePlanCard } from './live-plan-card'
import { HOME_MONEY } from './home'
import { Icon } from './icon'
import { MoneyLabel } from './money-label'
import { Press } from './press'

// B68.30 — a chat with a person on the phone (CHAT-DESIGN.md section 8, screen 4): the header with their initials, name
// and "Identity checked", the first line with a lock, what each of them said (words, photos, voice notes and files,
// opened on this phone), the line for a new device of theirs, and the composer.

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')

export const firstName = (name: string) => name.split(/\s+/)[0] || name

/** The first thing in every chat with a person (texts-light.json, ph pchat). */
export const personFirstLine = (name: string) => `Messages and calls with ${firstName(name)} are end-to-end encrypted. Talyvor can’t read them. Payments are never hidden.`

/** The line a new device of theirs leaves in the chat. */
export const deviceLine = (name: string, added: number) =>
  `${firstName(name)} added ${added === 1 ? 'a new device' : `${added} new devices`}. Your messages here reach ${added === 1 ? 'it' : 'them'} too.`

const minutes = (ms: number) => {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1 << 20 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1 << 20)).toFixed(1)} MB`)

/** The header: back, their initials, their name and "Identity checked", one Call button (B68.52), and the Sandbox label. */
export function PersonHeader({
  name,
  checked,
  keys,
  onCall,
}: {
  name: string
  checked: boolean
  /** B68.32: a scan of their code checked their keys */
  keys?: boolean
  /** B68.52: Call, which opens Voice or Video; none while the chat isn't on this phone */
  onCall?: () => void
}) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 56 }}>
      <Press kind="round" accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ width: 36, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="back" size={22} color={c.ink} />
      </Press>
      <View accessible accessibilityLabel={[name, checked ? 'identity checked' : '', keys ? 'keys checked' : ''].filter(Boolean).join(', ')} style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
          <Text style={{ fontFamily: fonts.display, fontSize: 15, color: c.ink2 }}>{initials(name)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.display, fontSize: 18, color: c.ink }}>
            {name}
          </Text>
          {checked || keys ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="shield" size={14} color={c.ink2} />
              {checked ? (
                <Text testID="pchat-checked" style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
                  Identity checked
                </Text>
              ) : null}
              {keys ? (
                <Text testID="pchat-keys-checked" style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
                  {checked ? ' · Keys checked' : 'Keys checked'}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
      {onCall ? (
        <Press kind="round" accessibilityRole="button" accessibilityLabel={`Call ${name}`} hitSlop={4} onPress={onCall} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
          <Icon name="call" size={20} color={c.ink} />
        </Press>
      ) : null}
      <MoneyLabel capability={HOME_MONEY} />
    </View>
  )
}

function FirstLine({ name }: { name: string }) {
  const { c } = useTheme()
  return (
    <View testID="pchat-first-line" style={{ alignSelf: 'center', maxWidth: 320, flexDirection: 'row', gap: 8, alignItems: 'flex-start', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      <View style={{ flexShrink: 0, paddingTop: 1 }}>
        <Icon name="lock" size={16} color={c.ink2} />
      </View>
      <Text style={{ flexShrink: 1, fontFamily: fonts.ui, fontSize: 12.5, lineHeight: 17, color: c.ink2 }}>{personFirstLine(name)}</Text>
    </View>
  )
}

/** A line from Talyvor in the chat, drawn as the day pill with its icon (the pot line, chat2.css .day.pot). */
function CentredLine({ words, icon = 'key', testID = 'pchat-device' }: { words: string; icon?: 'key' | 'call'; testID?: string }) {
  const { c } = useTheme()
  return (
    <View testID={`${testID}-line`} style={{ alignSelf: 'center', maxWidth: 320, marginVertical: 2 }}>
      <View testID={`${testID}-pill`} style={{ flexDirection: 'row', gap: 6, alignItems: 'center', borderRadius: 14, paddingVertical: 5, paddingHorizontal: 11, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
        <Icon name={icon} size={14} color={c.ink} />
        <Text style={{ flexShrink: 1, fontFamily: fonts.uiMedium, fontSize: 12, lineHeight: 16, color: c.ink }}>{words}</Text>
      </View>
    </View>
  )
}

/** Opens the media of a line on this phone once it is drawn: its file, or why it can't be opened. */
function useMediaFile(client: BffClient, said: MediaSaid, now: boolean) {
  const [got, setGot] = useState<{ uri?: string; failed?: boolean }>({})
  useEffect(() => {
    if (!now) return
    let live = true
    mediaFile(client, said).then(
      (uri) => live && setGot({ uri }),
      () => live && setGot({ failed: true }),
    )
    return () => void (live = false)
  }, [client, said, now])
  return got
}

const CANT_OPEN = 'This can’t be opened here any more. Media is kept for 30 days.'

function Photo({ client, said, mine }: { client: BffClient; said: Extract<MediaSaid, { t: 'photo' }>; mine: boolean }) {
  const { c } = useTheme()
  const { uri, failed } = useMediaFile(client, said, true)
  const width = 220
  const height = Math.round(Math.min(300, Math.max(120, said.width && said.height ? (width * said.height) / said.width : 165)))
  if (failed) return <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: mine ? c.page : c.ink2 }}>{CANT_OPEN}</Text>
  return (
    <View testID="pchat-photo" accessible accessibilityRole="image" accessibilityLabel="Photo" style={{ width, height, borderRadius: 14, overflow: 'hidden', backgroundColor: c.cloud }}>
      {uri ? <Image source={{ uri }} style={{ width, height }} contentFit="cover" /> : null}
    </View>
  )
}

let playing: AudioPlayer | null = null

/** The voice note's drawn wave (chat2.js voiceBub): the same bars for every note, never a reading of the sound. */
const WAVE = [5, 9, 14, 8, 12, 17, 10, 6, 13, 16, 9, 5, 11, 15, 8, 12, 6, 10]

/** The time under a bubble, and for mine the two ticks of a message sent (chat.css .bub .tm). */
export function Time({ at, mine, testID }: { at: string; mine: boolean; testID?: string }) {
  const { c } = useTheme()
  const ink = mine ? c.page : c.ink3
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 3 }}>
      <Text style={{ fontFamily: fonts.uiMedium, fontSize: 11, color: ink, opacity: mine ? 0.74 : 1, fontVariant: ['tabular-nums'] }}>{clock(at)}</Text>
      {mine ? (
        <View accessible accessibilityLabel="Sent" style={{ opacity: 0.74 }}>
          <Icon name="ticks" size={14} color={ink} />
        </View>
      ) : null}
    </View>
  )
}

function Voice({ client, said, mine, at }: { client: BffClient; said: Extract<MediaSaid, { t: 'voice' }>; mine: boolean; at: string }) {
  const { c } = useTheme()
  const [asked, setAsked] = useState(false)
  const { uri, failed } = useMediaFile(client, said, asked)
  const [on, setOn] = useState(false)
  const own = useRef<AudioPlayer | null>(null)
  useEffect(() => {
    if (!asked || !uri) return
    playing?.remove()
    const p = createAudioPlayer(uri)
    own.current = playing = p
    const sub = p.addListener('playbackStatusUpdate', (s) => setOn(s.playing))
    p.play()
    return () => {
      sub.remove()
      p.remove()
      if (playing === p) playing = null
    }
  }, [asked, uri])
  const ink = mine ? c.page : c.ink
  const press = () => {
    if (!asked) return setAsked(true)
    const p = own.current
    if (!p) return
    if (on) return p.pause()
    if (p.currentTime >= p.duration) void p.seekTo(0)
    p.play()
  }
  if (failed) return <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: mine ? c.page : c.ink2 }}>{CANT_OPEN}</Text>
  return (
    <View testID="pchat-voice" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Press kind="round" accessibilityRole="button" accessibilityLabel={on ? 'Pause the voice note' : `Play the voice note, ${minutes(said.ms)}`} onPress={press} radius={16} hitSlop={6}>
        <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: mine ? c.page : c.ink }}>
          <Icon name={on ? 'pause' : 'play'} size={14} color={mine ? c.ink : c.page} />
        </View>
      </Press>
      <View aria-hidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', alignItems: 'center', gap: 2.5, height: 20 }}>
        {WAVE.map((h, i) => (
          <View key={i} testID="pchat-wave-bar" style={{ width: 3, height: h, borderRadius: 2, backgroundColor: mine ? c.page : c.ink2, opacity: mine ? 0.7 : 1 }} />
        ))}
      </View>
      <Text style={{ fontFamily: fonts.uiMedium, fontSize: 13, color: ink, fontVariant: ['tabular-nums'] }}>{minutes(said.ms)}</Text>
      <Time at={at} mine={mine} testID="pchat-voice-time" />
    </View>
  )
}

function FileLine({ client, said, mine }: { client: BffClient; said: Extract<MediaSaid, { t: 'file' }>; mine: boolean }) {
  const { c } = useTheme()
  const [failed, setFailed] = useState(false)
  const ink = mine ? c.page : c.ink
  const open = async () => {
    try {
      await Sharing.shareAsync(await mediaFile(client, said), { mimeType: said.type || undefined, dialogTitle: said.name })
    } catch {
      setFailed(true)
    }
  }
  return (
    <Press kind="row" accessibilityRole="button" accessibilityLabel={`Open ${said.name}, ${size(said.media.bytes)}`} onPress={() => void open()}>
      <View testID="pchat-file" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: 240 }}>
        <Icon name="doc" size={22} color={ink} />
        <View style={{ flexShrink: 1 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.uiMedium, fontSize: 15, color: ink }}>
            {said.name}
          </Text>
          <Text style={{ fontFamily: fonts.ui, fontSize: 12, color: ink, opacity: 0.7 }}>{failed ? CANT_OPEN : size(said.media.bytes)}</Text>
        </View>
      </View>
    </Press>
  )
}

/** What one of them said: theirs in glass on the left, mine in ink on the right, the time under it. */
function Bubble({ client, line }: { client: BffClient; line: Line }) {
  const { c } = useTheme()
  const mine = line.from === 'me'
  const s = line.said
  return (
    <View testID={mine ? 'pchat-bubble-mine' : 'pchat-bubble-theirs'} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '84%' }}>
      <View
        style={{
          backgroundColor: mine ? c.ink : c.card,
          boxShadow: mine ? undefined : `inset 0 0 0 1px ${c.frostLine === 'transparent' ? c.hairline : c.frostLine}`,
          borderRadius: 20,
          [mine ? 'borderBottomRightRadius' : 'borderBottomLeftRadius']: 6,
          padding: s.t === 'photo' ? 6 : undefined,
          paddingHorizontal: s.t === 'photo' ? 6 : 14,
          paddingTop: s.t === 'photo' ? 6 : 10,
          paddingBottom: s.t === 'voice' ? 10 : 8,
          gap: 2,
        }}>
        {s.t === 'text' || s.t === 'paid' || s.t === 'plan' ? <Text style={{ fontFamily: fonts.ui, fontSize: 15, lineHeight: 21, color: mine ? c.page : c.ink }}>{s.words}</Text> : null}
        {s.t === 'photo' ? <Photo client={client} said={s} mine={mine} /> : null}
        {s.t === 'voice' ? <Voice client={client} said={s} mine={mine} at={line.at} /> : null}
        {s.t === 'file' ? <FileLine client={client} said={s} mine={mine} /> : null}
        {s.t === 'unknown' ? <Text style={{ fontFamily: fonts.ui, fontSize: 15, color: mine ? c.page : c.ink2 }}>This message needs a newer version of Talyvor.</Text> : null}
        {s.t === 'voice' ? null : (
          <View style={{ paddingRight: s.t === 'photo' ? 8 : 0 }}>
            <Time at={line.at} mine={mine} />
          </View>
        )}
      </View>
    </View>
  )
}

/** The chat as drawn: the first line, then what was said oldest first with a day pill before each day. */
/** B68.31 — a payment line is a card only once Lens's record of it is found (`records`, by line); until then, and for
 * a payment Lens has no record of, it is the message's own words. A request is its card; a decline is shown on it.
 * B69.38 — a plan line is its live card once Lens reads its link (`plans`, by token), "No longer shared" once a link this
 * phone read live is off, and the link as text while it reads as no plan. */
/** B68.52 — each call that ended is a centred line where it ended, from Lens's call record (`calls`): "Missed call" when
 * nobody answered. */
export function PersonThread({
  client,
  name,
  lines,
  records = {},
  asks = {},
  plans = {},
  calls = [],
  onPayAsk,
}: {
  client: BffClient
  name: string
  lines: readonly Line[]
  records?: Record<string, PaidRecord>
  asks?: Record<string, 'wait' | 'paid' | 'declined'>
  plans?: Record<string, PlanRead>
  calls?: readonly ChatCall[]
  onPayAsk?: (ask: Extract<Line['said'], { t: 'ask' }>) => void
}) {
  const shown = withCalls(lines, calls)
  return (
    <View accessibilityLabel={`Your chat with ${name}`} style={{ gap: 7 }}>
      <FirstLine name={name} />
      {shown.map((item, i) => {
        const words = dayWords(item.at)
        const pill = i === 0 || dayWords(shown[i - 1]!.at) !== words ? <DayPill words={words} /> : null
        if (item.call)
          return (
            <Fragment key={`call-${item.call.call_id}`}>
              {pill}
              <CentredLine icon="call" testID="pchat-call" words={`${callLineWords(item.call)} · ${clock(item.at)}`} />
            </Fragment>
          )
        const l = item.line
        return (
          <Fragment key={l.key}>
            {pill}
            {l.said.t === 'device' ? (
              <CentredLine words={deviceLine(name, l.said.added)} />
            ) : l.said.t === 'paid' && records[l.key] ? (
              <PaidCard record={records[l.key]!} mine={l.from === 'me'} />
            ) : l.said.t === 'plan' && Object.hasOwn(plans, l.said.token) ? (
              <LivePlanCard token={l.said.token} read={plans[l.said.token]!} mine={l.from === 'me'} at={l.at} />
            ) : l.said.t === 'ask' ? (
              <AskCard said={l.said} mine={l.from === 'me'} name={name} state={Object.hasOwn(asks, l.said.id) ? asks[l.said.id]! : 'wait'} onPay={onPayAsk ? () => onPayAsk(l.said as Extract<Line['said'], { t: 'ask' }>) : undefined} />
            ) : (
              <Bubble client={client} line={l} />
            )}
          </Fragment>
        )
      })}
    </View>
  )
}

type Shown = { at: string; line: Line; call?: undefined } | { at: string; call: ChatCall; line?: undefined }

/** The chat's lines (a decline is shown on its request) with each ended call placed where it ended. */
function withCalls(lines: readonly Line[], calls: readonly ChatCall[]): Shown[] {
  const out: Shown[] = []
  const ended = endedCalls(calls)
  let i = 0
  for (const line of lines) {
    if (line.said.t === 'decline') continue
    while (i < ended.length && Date.parse(ended[i]!.ended_at) < Date.parse(line.at)) out.push({ at: ended[i]!.ended_at, call: ended[i++]! })
    out.push({ at: line.at, line })
  }
  for (; i < ended.length; i++) out.push({ at: ended[i]!.ended_at, call: ended[i]! })
  return out
}

/** The composer: Add (a photo, the camera or a file), the message box, and Send, or the microphone to hold while the
 * box is empty. */
export function PersonComposer({
  name,
  text,
  onText,
  sending,
  recording,
  onSend,
  onAdd,
  onHoldStart,
  onHoldEnd,
  currency,
  onMoney,
}: {
  name: string
  text: string
  onText: (t: string) => void
  sending: boolean
  recording: boolean
  onSend: () => void
  onAdd: () => void
  onHoldStart: () => void
  onHoldEnd: () => void
  /** B68.31 — the currency of the account a payment leaves: the money button shows its sign */
  currency?: string
  onMoney?: () => void
}) {
  const { c } = useTheme()
  const empty = text.trim() === ''
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {onMoney ? (
        <Press kind="round" accessibilityRole="button" accessibilityLabel="Money: send, request or split" onPress={onMoney} disabled={sending || recording} radius={26}>
          <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.page, borderWidth: 1.5, borderColor: c.control }}>
            <Text style={{ fontFamily: fonts.display, fontSize: 22, color: c.ink }}>{currencySign(currency ?? null)}</Text>
          </View>
        </Press>
      ) : null}
      <Press kind="round" accessibilityRole="button" accessibilityLabel="Add a photo, a file or the camera" onPress={onAdd} disabled={sending || recording} radius={26}>
        <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.page, borderWidth: 1.5, borderColor: c.control }}>
          <Icon name="plus" size={20} color={c.ink} />
        </View>
      </Press>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 26, borderWidth: 1.5, borderColor: recording ? c.danger : c.control, backgroundColor: c.page, paddingLeft: 16, paddingRight: 3 }}>
        {recording ? (
          <Text style={{ flex: 1, fontFamily: fonts.ui, fontSize: 16, color: c.danger }}>Recording. Let go to send.</Text>
        ) : (
          <TextInput
            accessibilityLabel={`Message ${firstName(name)}`}
            placeholder="Message"
            placeholderTextColor={c.ink3}
            maxLength={4000}
            value={text}
            onChangeText={onText}
            onSubmitEditing={onSend}
            returnKeyType="send"
            style={{ flex: 1, height: '100%', fontFamily: fonts.ui, fontSize: 16, color: c.ink }}
          />
        )}
        {empty ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Voice note"
            accessibilityHint="Hold to record, let go to send"
            disabled={sending}
            onPressIn={(_: GestureResponderEvent) => onHoldStart()}
            onPressOut={(_: GestureResponderEvent) => onHoldEnd()}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: recording ? c.danger : c.ink, opacity: sending ? 0.5 : 1 }}>
            <Icon name="mic" size={18} color={c.page} />
          </Pressable>
        ) : (
          <Press
            kind="round"
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: sending }}
            accessibilityHint={sending ? 'Sending…' : undefined}
            disabled={sending}
            onPress={onSend}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.ink, opacity: sending ? 0.5 : 1 }}>
            <Icon name="arrowUp" size={16} color={c.page} />
          </Press>
        )}
      </View>
    </View>
  )
}
