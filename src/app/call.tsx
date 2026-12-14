import { VideoView } from '@livekit/react-native'
import { ScreenCapturePickerView } from '@livekit/react-native-webrtc'
import { router } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { findNodeHandle, NativeModules, Platform, StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'

import { type CallTile, type CallView, callStatus, currentCall, videoCappedText } from '@/call'
import { thisChatDevice } from '@/chat-device'
import { groupSummaries } from '@/group-chat'
import { useHues } from '@/components/backdrop'
import { HOME_MONEY } from '@/components/home'
import { Icon, type IconName } from '@/components/icon'
import { MoneyLabel } from '@/components/money-label'
import { firstName, initials } from '@/components/person-thread'
import { Press } from '@/components/press'
import { Body, Button, Screen } from '@/components/ui'
import { useSession } from '@/session'
import { alpha, fonts, over, useTheme } from '@/theme'

// B68.52 — a call (CHAT-DESIGN.md section 8, screen 8, `call`), opened from Call in a person's chat or by answering on
// the phone's own call screen. Top: "End-to-end encrypted", shown only once LiveKit reports the call encrypted with the
// chat's key (call.ts), and Sandbox. Voice: their initials at 128, the name, "Voice call · 00:42". Video: their camera
// as one large tile with a small "You" tile. Four round controls 64 wide with a word under each: Mute, Speaker or Flip,
// Video or Camera, End (danger fill, the only one).
// B57.267 — in Pocket: their tile is the account's two colours over the dark tile, the chip has its outline, and the
// initials sit on glass (the reference's .vid, .chip and .av.xl).
// B68.53 — Share screen under the status, once the call is encrypted; while this phone's screen is shared, a bar at the
// top says "You’re sharing your screen" with Stop. Their shared screen takes the large tile in place of their camera.
// B57.269 — in Pocket: Share screen is the call's chip, as the thread's quick chips draw one you press (.chip, 40 high,
// the word in ink); the bar is End's danger fill; their screen sits whole on their tile under its caption (.vid .cap).
// B68.83 — a group call: the group's name, and a grid of tiles in place of the two-person view, one for this phone and
// one for each of the group's people in the call, each their camera or shared screen, or their initials. Past 8 people
// the call is voice alone: Video and Share screen go, and a line says why.
// B57.275 — in Pocket: each tile is the call's own tile at half the width (.vid): the account's two colours, the first
// name in the call's caption (.cap), and with no camera the initials on the call's glass (.av.xl) at 64.

const DARK_TILE = '#17181C'

const leave = () => (router.canGoBack() ? router.back() : router.replace('/'))

/** One round control, as the prototype's .cb draws it: a 64-wide circle over its word; ink when on, danger for End. */
function Control({ icon, label, on, end, onPress }: { icon: IconName; label: string; on?: boolean; end?: boolean; onPress: () => void }) {
  const { c } = useTheme()
  const fill = end ? c.danger : on ? c.primary : c.cloud
  return (
    <Press
      kind="round"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={end ? undefined : { selected: !!on }}
      onPress={onPress}
      style={{ width: 76, alignItems: 'center', gap: 7 }}>
      <View testID={`call-${label.toLowerCase()}`} style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: fill, boxShadow: end || on ? undefined : `inset 0 0 0 1px ${c.frostLine}`, alignItems: 'center', justifyContent: 'center' }}>
        <View style={end ? { transform: [{ rotate: '135deg' }] } : undefined}>
          <Icon name={icon} size={24} color={end ? c.page : on ? c.onPrimary : c.ink} />
        </View>
      </View>
      <Text style={{ fontFamily: fonts.uiMedium, fontSize: 12.5, color: c.ink }}>{label}</Text>
    </Press>
  )
}

/** The bar while this phone's screen is shared: what is happening, and Stop. */
function SharingBar({ onStop }: { onStop: () => void }) {
  const { c } = useTheme()
  return (
    <View testID="call-sharing" accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingLeft: 16, paddingRight: 6, borderRadius: 24, backgroundColor: c.danger, marginBottom: 12 }}>
      <Icon name="screen" size={18} color={c.page} />
      <Text style={{ flex: 1, fontFamily: fonts.uiMedium, fontSize: 15, color: c.page }}>You’re sharing your screen</Text>
      <Press accessibilityRole="button" accessibilityLabel="Stop" onPress={onStop} style={{ height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: c.page, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: c.danger }}>Stop</Text>
      </Press>
    </View>
  )
}

/** Share screen, as a pill under the call's status. On an iPhone it opens the phone's own broadcast start through the
 * picker it holds (LiveKit's ScreenCapturePickerView, named to the extension by plugins/with-screen-share.js). */
function ShareScreen({ onShare }: { onShare: (pick?: () => Promise<void>) => void }) {
  const { c } = useTheme()
  const picker = useRef(null)
  const pick = async () => {
    const tag = findNodeHandle(picker.current)
    if (tag != null) await NativeModules.LKRNScreenCapturePickerViewManager?.show(tag)
  }
  return (
    <View style={{ alignItems: 'center', marginTop: 14 }}>
      <Press
        testID="call-share"
        accessibilityRole="button"
        accessibilityLabel="Share screen"
        onPress={() => onShare(Platform.OS === 'ios' ? pick : undefined)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: 14, borderRadius: 999, backgroundColor: c.cloud2, boxShadow: `inset 0 0 0 1px ${alpha(c.ink, 0.08)}` }}>
        <Icon name="screen" size={16} color={c.ink} />
        <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: c.ink }}>Share screen</Text>
      </Press>
      {Platform.OS === 'ios' ? (
        <View pointerEvents="none" style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}>
          <ScreenCapturePickerView ref={picker} />
        </View>
      ) : null}
    </View>
  )
}

/** Their initials on the call's glass (.av.xl), 128 wide on the call and 64 on a group call's tile. */
function Face({ name, words, size = 128 }: { name: string; words?: string; size?: number }) {
  const { c, dark } = useTheme()
  return (
    <View testID="call-face" style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: alpha(c.page, dark ? 0.74 : 0.78), boxShadow: `inset 0 0 0 1px ${c.line}`, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: fonts.display, fontSize: Math.round((size * 42) / 128), color: c.ink }}>{words ?? initials(name)}</Text>
    </View>
  )
}

/** A tile's caption (.vid .cap): white words on a dark pill at the tile's lower left. */
function Caption({ words }: { words: string }) {
  return (
    <View testID="call-cap" style={{ position: 'absolute', left: 14, bottom: 12, maxWidth: '80%', paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: 'rgba(17,18,22,0.62)' }}>
      <Text numberOfLines={1} style={{ fontFamily: fonts.uiMedium, fontSize: 12.5, color: '#FFFFFF' }}>
        {words}
      </Text>
    </View>
  )
}

/** Their tile's ground: the first colour at 55% and the second at 50% over the dark tile, at 150° (the reference's .vid). */
function VideoWash() {
  const [h1, h2] = useHues()
  return (
    <Svg testID="call-video-wash" width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <LinearGradient id="call-video-wash" x1="0.25" y1="0.067" x2="0.75" y2="0.933">
          <Stop offset="0" stopColor={over(h1, 0.55, DARK_TILE)} />
          <Stop offset="1" stopColor={over(h2, 0.5, DARK_TILE)} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#call-video-wash)" />
    </Svg>
  )
}

/** One tile of a group call: their camera or shared screen, or their initials, under their name. */
function Tile({ name, track, screen, mine, front }: { name: string; track: CallTile['track']; screen?: boolean; mine?: boolean; front?: boolean }) {
  return (
    <View
      testID="call-tile"
      accessible
      accessibilityRole="image"
      accessibilityLabel={mine ? 'You' : `${firstName(name)}’s ${screen ? 'screen' : track ? 'camera' : 'tile'}`}
      style={{ width: '48.5%', aspectRatio: 0.8, borderRadius: 22, overflow: 'hidden', backgroundColor: DARK_TILE, alignItems: 'center', justifyContent: 'center' }}>
      <VideoWash />
      {track ? (
        <VideoView videoTrack={track} objectFit={screen ? 'contain' : 'cover'} mirror={mine && front} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
      ) : (
        <Face name={name} words={mine ? 'You' : undefined} size={64} />
      )}
      <Caption words={mine ? 'You' : firstName(name)} />
    </View>
  )
}

export default function CallScreen() {
  const { client } = useSession()
  const { c } = useTheme()
  const [session] = useState(currentCall)
  const [view, setView] = useState<CallView | null>(session?.view ?? null)
  const [name, setName] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => (session ? session.watch(setView) : leave()), [session])
  // Their name as Lens holds it for this person's contacts, never from the address that opened the call.
  useEffect(() => {
    if (!session || session.group) return
    void client
      .chatContacts()
      .then((got) => {
        const p = (got.contacts ?? []).find((p) => p.id === session.person)
        setName(p ? p.name || p.handle : '')
      })
      .catch(() => undefined)
  }, [client, session])
  // A group call: the group's name as this phone holds it, and its people's as Lens and the contacts hold them.
  useEffect(() => {
    const group = session?.group
    if (!group) return
    void groupSummaries()
      .then((all) => setName(all.find((g) => g.group === group)?.name ?? ''))
      .catch(() => undefined)
    void (async () => {
      const got: Record<string, string> = {}
      const me = await thisChatDevice()
      for (const p of (me ? (await client.chatGroup(me, group).catch(() => null))?.people : null) ?? []) if (p.person && (p.name || p.handle)) got[p.person] = (p.name || p.handle)!
      for (const p of (await client.chatContacts().catch(() => null))?.contacts ?? []) got[p.id] = p.name || p.handle
      setNames(got)
    })()
  }, [client, session])
  useEffect(() => {
    if (!view?.since || view.ended) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [view?.since, view?.ended])
  // Ended by End or by the other person: back to the chat. Ended for a reason: the reason stays until Back.
  useEffect(() => {
    if (view?.ended && !view.error) leave()
  }, [view?.ended, view?.error])

  if (!session || !view) return null
  const group = session.group != null
  const video = view.camera || view.theirs != null || view.tiles.some((t) => t.track)
  const who = name || (group ? 'Group' : 'Talyvor')
  const status = callStatus(video ? 'video' : 'voice', view.since, now)
  const tile = `${firstName(who)}’s ${view.theirScreen ? 'screen' : 'camera'}`
  const share = view.encrypted && !view.sharing && !view.videoCapped ? <ShareScreen onShare={(pick) => void session.share(pick)} /> : null

  return (
    <Screen
      fill
      header={
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44 }}>
          {view.encrypted ? (
            <View testID="call-encrypted" style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: c.cloud2, boxShadow: `inset 0 0 0 1px ${alpha(c.ink, 0.08)}` }}>
              <Icon name="lock" size={14} color={c.ink2} />
              <Text style={{ fontFamily: fonts.uiMedium, fontSize: 13, color: c.ink2 }}>End-to-end encrypted</Text>
            </View>
          ) : null}
          <View style={{ flex: 1 }} />
          <MoneyLabel capability={HOME_MONEY} />
        </View>
      }
      footer={
        view.ended ? undefined : (
          <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingTop: 10, paddingBottom: 12 }}>
            <Control icon="mic" label={view.muted ? 'Muted' : 'Mute'} on={view.muted} onPress={() => void session.mute()} />
            {video ? (
              <Control icon="repeat" label="Flip" on={!view.front} onPress={() => void session.flip()} />
            ) : (
              <Control icon="speaker" label="Speaker" on={view.speaker} onPress={() => void session.speaker()} />
            )}
            {view.videoCapped ? null : <Control icon="video" label={video ? 'Camera' : 'Video'} on={video && view.camera} onPress={() => void session.camera()} />}
            <Control icon="call" label="End" end onPress={() => void session.end()} />
          </View>
        )
      }>
      {view.sharing ? <SharingBar onStop={() => void session.stopSharing()} /> : null}
      {view.ended && view.error ? (
        <View style={{ flex: 1, justifyContent: 'center', gap: 16 }}>
          <Body>{view.error}</Body>
          <Button label="Back" onPress={leave} />
        </View>
      ) : group ? (
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={{ fontFamily: fonts.display, fontSize: 22, color: c.ink, textAlign: 'center' }}>{who}</Text>
          <Text testID="call-status" style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink, textAlign: 'center' }}>
            {status}
          </Text>
          {view.videoCapped ? <Body muted style={{ textAlign: 'center' }}>{videoCappedText}</Body> : null}
          <View testID="call-grid" style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10, marginTop: 10 }}>
            <Tile name="You" track={view.mine} mine front={view.front} />
            {view.tiles.map((t) => (
              <Tile key={t.device} name={(t.person && names[t.person]) || 'Someone'} track={t.track} screen={t.screen} />
            ))}
          </View>
          {share}
        </View>
      ) : video ? (
        <View style={{ flex: 1, gap: 6 }}>
          <View accessible accessibilityRole="image" accessibilityLabel={tile} style={{ flex: 1, minHeight: 360, borderRadius: 30, overflow: 'hidden', backgroundColor: DARK_TILE, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
            <VideoWash />
            {view.theirs ? <VideoView videoTrack={view.theirs} objectFit={view.theirScreen ? 'contain' : 'cover'} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} /> : <Face name={who} />}
            <Caption words={tile} />
            <View testID="call-you" style={{ position: 'absolute', right: 12, top: 12, width: 84, height: 118, borderRadius: 18, overflow: 'hidden', backgroundColor: DARK_TILE, boxShadow: '0 0 0 2px rgba(255,255,255,0.5)', alignItems: 'center', justifyContent: 'center' }}>
              {view.mine ? <VideoView videoTrack={view.mine} objectFit="cover" mirror={view.front} zOrder={1} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} /> : null}
              {view.camera ? (view.mine ? null : <Text style={{ fontFamily: fonts.uiMedium, fontSize: 13, color: '#FFFFFF' }}>You</Text>) : <Icon name="video" color="#FFFFFF" />}
            </View>
          </View>
          <Text style={{ fontFamily: fonts.display, fontSize: 22, color: c.ink, textAlign: 'center' }}>{who}</Text>
          <Text testID="call-status" style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink, textAlign: 'center' }}>
            {status}
          </Text>
          {share}
        </View>
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <View style={{ padding: 10 }}>
            <Face name={who} />
          </View>
          <Text style={{ fontFamily: fonts.display, fontSize: 30, color: c.ink, textAlign: 'center', marginTop: 10 }}>{who}</Text>
          <Text testID="call-status" style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink, textAlign: 'center' }}>
            {status}
          </Text>
          {share}
        </View>
      )}
    </Screen>
  )
}
