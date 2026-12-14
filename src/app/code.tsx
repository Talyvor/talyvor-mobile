import { BffError, refusalText, type AgentConnectView, type ChatPerson, type ChatProfile, type ChatWebPairing, type SignInAsk } from '@talyvor/bff-client'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { File, Paths } from 'expo-file-system'
import { Asset, requestPermissionsAsync } from 'expo-media-library'
import { router, useLocalSearchParams } from 'expo-router'
import * as Sharing from 'expo-sharing'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import Svg, { Defs, Image as SvgImage, Path, RadialGradient, Rect, Stop } from 'react-native-svg'
import { encode } from 'uqr'

import { openAgentConnect, readAgentCode } from '@/agent-connect'
import { chatsOn, checkKeptCode, keepCode, mismatchText, myCode, readPersonCode, scanPersonCode, type PersonCode, type Scanned } from '@/chat-code'
import { Icon } from '@/components/icon'
import { ConnectAgentSheet, LinkSheet, SignInSheet } from '@/components/link-sheets'
import { MoneyLabel } from '@/components/money-label'
import { BottomSheet } from '@/components/pay-sheet'
import { initials } from '@/components/person-thread'
import { Press } from '@/components/press'
import { HOME_MONEY } from '@/components/home'
import { Body, Button, Field, Headline, Note, Screen } from '@/components/ui'
import { fromBase64url } from '@/keys'
import { openLink, openSignIn, readLinkCode, readSignInCode, type LinkCode } from '@/link-and-sign-in'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// B68.32 — Codes (CHAT-DESIGN.md section 8, screen 7, `code`): two tabs. My code: a white tile with the QR code and the
// app icon in its middle, the name, the handle, "Identity checked", Share and Save. Scan: the camera with four corners
// and a tangerine line; the camera is asked for only when Scan opens. A scanned person's keys are checked against what
// Lens gives (chat-code.ts) and the person shown with Message; a scan never acts on its own.
// B57.263 — in Pocket: the title in the middle of the bar (the prototype's navBack), soft Share and Save with the share
// and picture marks, and the found person's sheet with their initials beside the handle (SH.foundPerson).

/** The QR tile's side, and the app icon's share of it (the prototype's .qr img, 19%). Error correction H keeps it
 * readable with the middle covered. */
export const QR_SIDE = 232
export const ICON_SHARE = 0.19

type Tab = 'mine' | 'scan'

const problemOf = (err: unknown) => (err instanceof BffError ? refusalText(err) : err instanceof Error ? err.message : 'Something went wrong. Nothing changed.')

/** The person's QR code with the app icon in its middle, drawn in one SVG so Share and Save carry the icon too. */
function PersonQr({ text, svgRef }: { text: string; svgRef: React.RefObject<Svg | null> }) {
  const { c } = useTheme()
  const { data, size } = encode(text, { border: 2, ecc: 'H' })
  const path = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('')
  const icon = size * ICON_SHARE
  const pad = icon * 0.2
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="Your code" testID="my-qr" style={{ alignSelf: 'center', marginBottom: 6, borderRadius: 18, overflow: 'hidden', backgroundColor: '#FFFFFF', boxShadow: `0 0 0 1px ${c.hairline}` }}>
      <Svg ref={svgRef} width={QR_SIDE} height={QR_SIDE} viewBox={`0 0 ${size} ${size}`}>
        <Rect width={size} height={size} fill="#FFFFFF" />
        <Path d={path} fill="#111216" />
        <Rect x={(size - icon) / 2 - pad} y={(size - icon) / 2 - pad} width={icon + 2 * pad} height={icon + 2 * pad} rx={pad * 2} fill="#FFFFFF" />
        <SvgImage href={require('../../assets/logo/app-icon-120.png')} x={(size - icon) / 2} y={(size - icon) / 2} width={icon} height={icon} />
      </Svg>
    </View>
  )
}

/** The code as a PNG in the app's cache, for Share and Save. */
function codeFile(svg: Svg | null): Promise<File> {
  return new Promise((resolve, reject) => {
    if (!svg) return reject(new Error('Your code isn’t drawn yet.'))
    svg.toDataURL(
      (base64) => {
        try {
          const file = new File(Paths.cache, 'talyvor-code.png')
          if (file.exists) file.delete()
          file.create()
          file.write(fromBase64url(base64) as Uint8Array<ArrayBuffer>)
          resolve(file)
        } catch (err) {
          reject(err)
        }
      },
      { width: 720, height: 720 },
    )
  })
}

function Tabs({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const { c } = useTheme()
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
      {(
        [
          ['mine', 'My code'],
          ['scan', 'Scan'],
        ] as const
      ).map(([k, words]) => {
        const on = k === tab
        return (
          <Pressable
            key={k}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onTab(k)}
            style={{ flex: 1, maxWidth: 150, height: 44, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 999, backgroundColor: on ? c.primary : c.cloud, boxShadow: on ? undefined : `inset 0 0 0 1px ${c.frostLine}` }}>
            <Text style={{ fontFamily: fonts.uiBold, fontSize: 14, color: on ? c.onPrimary : c.ink2 }}>{words}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

/** The bar: back, the title in its middle, and Sandbox (the prototype's navBack). */
function CodesBar() {
  const { c } = useTheme()
  return (
    <View testID="codes-bar" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56 }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 56, right: 56, alignItems: 'center' }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ fontFamily: fonts.display, fontSize: 19, letterSpacing: -0.4, color: c.ink }}>
          Codes
        </Text>
      </View>
      <Press kind="round" accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ width: 36, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="back" size={22} color={c.ink} />
      </Press>
      <View style={{ justifyContent: 'center' }}>
        <MoneyLabel capability={HOME_MONEY} />
      </View>
    </View>
  )
}

function Checked({ words, testID, small }: { words: string; testID: string; small?: boolean }) {
  const { c } = useTheme()
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <Icon name="shield" size={14} color={c.ink2} />
      <Text style={{ fontFamily: fonts.ui, fontSize: small ? 13 : 14, color: c.ink2 }}>{words}</Text>
    </View>
  )
}

function TurnOnChats() {
  return (
    <View style={{ gap: 12 }}>
      <Body>Turn on encrypted chats on this phone. If you already chat on another phone, it approves this one.</Body>
      <Button primary label="Your devices" onPress={() => router.push('/settings/devices')} />
    </View>
  )
}

/** My code; a person with no handle yet takes one here first, as their code is their handle. */
function MyCode({ on }: { on: boolean }) {
  const { client } = useSession()
  const { c } = useTheme()
  const svg = useRef<Svg>(null)
  const [mine, setMine] = useState<{ me: ChatProfile; text: string } | null>(null)
  const [noHandle, setNoHandle] = useState(false)
  const [handle, setHandle] = useState('')
  const [name, setName] = useState('')
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setMine(await myCode(client))
      setNoHandle(false)
      setProblem('')
    } catch (err) {
      if (err instanceof BffError && err.status === 404) setNoHandle(true)
      else setProblem(problemOf(err))
    }
  }, [client])

  useEffect(() => {
    if (!on) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [on, load])

  const act = async (work: () => Promise<string | void>) => {
    setBusy(true)
    setProblem('')
    setSaid('')
    try {
      const line = await work()
      if (line) setSaid(line)
    } catch (err) {
      setProblem(problemOf(err))
    } finally {
      setBusy(false)
    }
  }

  if (!on) return <TurnOnChats />
  return (
    <View style={{ gap: 14 }}>
      {noHandle ? (
        <View testID="take-handle" style={{ gap: 10 }}>
          <Body>Your code shows your name and your handle. Choose them first.</Body>
          <Field label="Your name" value={name} onChangeText={setName} autoCorrect={false} />
          <Field label="Handle" value={handle} onChangeText={setHandle} autoCapitalize="none" autoCorrect={false} />
          <Body muted>3 to 30 letters, digits, dots or underscores. You can change it once a month.</Body>
          <Button
            primary
            label="Save"
            disabled={busy || !handle.trim() || !name.trim()}
            onPress={() =>
              act(async () => {
                await client.setChatMe({ handle: handle.trim(), name: name.trim() })
                await load()
              })
            }
          />
        </View>
      ) : null}
      {mine ? (
        <>
          <View testID="my-code" style={{ alignItems: 'center', gap: 8, borderRadius: 24, paddingVertical: 22, paddingHorizontal: 16, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
            <PersonQr text={mine.text} svgRef={svg} />
            <Text style={{ fontFamily: fonts.display, fontSize: 22, color: c.ink }}>{mine.me.name}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>@{mine.me.handle}</Text>
              {mine.me.identity_checked ? (
                <>
                  <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>·</Text>
                  <Checked words="Identity checked" testID="my-code-checked" />
                </>
              ) : null}
            </View>
          </View>
          <Body muted style={{ textAlign: 'center' }}>
            People scan this to add you or to pay you. It shows your name, never your balance.
          </Body>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button
                label="Share"
                variant="secondary"
                icon="share"
                disabled={busy}
                onPress={() =>
                  act(async () => {
                    await Sharing.shareAsync((await codeFile(svg.current)).uri, { mimeType: 'image/png', dialogTitle: 'Your code' })
                  })
                }
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label="Save"
                variant="secondary"
                icon="image"
                disabled={busy}
                onPress={() =>
                  act(async () => {
                    if (!(await requestPermissionsAsync(true, ['photo'])).granted) throw new Error('Talyvor needs to add to your photos to save your code. Turn it on in Settings.')
                    await Asset.create((await codeFile(svg.current)).uri)
                    return 'Your code is saved to your photos.'
                  })
                }
              />
            </View>
          </View>
        </>
      ) : null}
      {said ? <Note icon="check">{said}</Note> : null}
      {problem ? (
        <Note icon="x" tone="warn" testID="code-problem">
          {problem}
        </Note>
      ) : null}
    </View>
  )
}

/** The camera with four corners and the tangerine line, as the prototype's .cam. */
function Camera({ live, onScanned }: { live: boolean; onScanned: (text: string) => void }) {
  const { c } = useTheme()
  const corner = { position: 'absolute' as const, width: 34, height: 34, borderColor: '#FFFFFF' }
  return (
    <View testID="scan-camera" accessible accessibilityLabel="The camera, looking for a code" style={{ height: 300, borderRadius: 28, overflow: 'hidden', backgroundColor: '#0B0C10' }}>
      {/* .cam's glow, radial-gradient(120% 90% at 50% 30%, #2A2D34, #0B0C10 70%), under the camera until it draws */}
      <Svg pointerEvents="none" style={{ position: 'absolute', inset: 0 }} width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
        <Defs>
          <RadialGradient id="cam-glow" cx="50" cy="30" r="120" gradientUnits="userSpaceOnUse" gradientTransform="translate(50 30) scale(1 0.75) translate(-50 -30)">
            <Stop offset="0" stopColor="#2A2D34" />
            <Stop offset="0.7" stopColor="#0B0C10" />
          </RadialGradient>
        </Defs>
        <Rect width="100" height="100" fill="url(#cam-glow)" />
      </Svg>
      {live && Platform.OS !== 'web' ? <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => onScanned(data)} /> : null}
      <View pointerEvents="none" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 18 }}>
        <View style={{ position: 'absolute', top: 44, width: 194, height: 194 }}>
          <View style={[corner, { left: 0, top: 0, borderLeftWidth: 3.5, borderTopWidth: 3.5, borderTopLeftRadius: 14 }]} />
          <View style={[corner, { right: 0, top: 0, borderRightWidth: 3.5, borderTopWidth: 3.5, borderTopRightRadius: 14 }]} />
          <View style={[corner, { left: 0, bottom: 0, borderLeftWidth: 3.5, borderBottomWidth: 3.5, borderBottomLeftRadius: 14 }]} />
          <View style={[corner, { right: 0, bottom: 0, borderRightWidth: 3.5, borderBottomWidth: 3.5, borderBottomRightRadius: 14 }]} />
          <View testID="scan-line" style={{ position: 'absolute', left: 12, right: 12, top: 12, height: 2, borderRadius: 2, backgroundColor: c.tangerine, boxShadow: `0 0 14px 2px ${c.tangerine}` }} />
        </View>
        <Text style={{ fontFamily: fonts.uiBold, fontSize: 14.5, color: '#FFFFFF' }}>Point at a Talyvor code</Text>
      </View>
    </View>
  )
}

/** Scan: the camera, asked for only now, and what a scanned person's code found. */
function Scan({ on }: { on: boolean }) {
  const { client } = useSession()
  const { c } = useTheme()
  const [permission, askPermission] = useCameraPermissions()
  const asked = useRef(false)
  const [found, setFound] = useState<{ scanned: Scanned & { person: ChatPerson }; code: PersonCode; contact: boolean } | null>(null)
  // B68.59 — a computer's code or a site's sign-in code opens its sheet (screen 9); the scan only reads.
  const [link, setLink] = useState<{ code: LinkCode; pairing: ChatWebPairing } | null>(null)
  const [signInAsk, setSignInAsk] = useState<SignInAsk | null>(null)
  // B68.61 — an agent's code opens Connect this agent? (screen 10); the scan only reads.
  const [agent, setAgent] = useState<{ code: string; view: AgentConnectView } | null>(null)
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const reading = useRef(false)
  const last = useRef('')

  useEffect(() => {
    // The camera is asked for only here, once Scan opens.
    if (!on || asked.current || !permission || permission.granted) return
    asked.current = true
    void askPermission()
  }, [on, permission, askPermission])

  const onScanned = async (text: string) => {
    if (reading.current || found || link || signInAsk || agent || text === last.current) return
    last.current = text
    setSaid('')
    setProblem('')
    const linkCode = readLinkCode(text)
    const signInId = readSignInCode(text)
    const agentCode = readAgentCode(text)
    if (linkCode || signInId || agentCode) {
      reading.current = true
      try {
        if (linkCode) setLink({ code: linkCode, pairing: await openLink(client, linkCode) })
        else if (agentCode) setAgent({ code: agentCode, view: await openAgentConnect(client, agentCode) })
        else setSignInAsk(await openSignIn(client, signInId!))
      } catch (err) {
        setProblem(problemOf(err))
      } finally {
        reading.current = false
      }
      return
    }
    const code = readPersonCode(text)
    if (!code) {
      setProblem('That isn’t a person’s Talyvor code. Nothing changed.')
      return
    }
    reading.current = true
    try {
      const scanned = await scanPersonCode(client, code)
      if (scanned.kind === 'nobody') setProblem('Nobody on Talyvor has this code. Nothing changed.')
      else {
        const contacts = await client.chatContacts()
        setFound({ scanned, code, contact: (contacts.contacts ?? []).some((p) => p.id === scanned.person.id) })
      }
    } catch (err) {
      setProblem(problemOf(err))
    } finally {
      reading.current = false
    }
  }

  const close = () => {
    setFound(null)
    setLink(null)
    setSignInAsk(null)
    setAgent(null)
    last.current = ''
  }

  const message = async () => {
    if (!found) return
    const { person } = found.scanned
    if (found.contact) {
      close()
      router.push(`/people/${person.id}`)
      return
    }
    setBusy(true)
    try {
      // Pressed, not scanned: asking them to chat is the person's own choice.
      const { status } = await client.askChatContact(person.id)
      if (found.scanned.kind === 'later') await keepCode(person.id, found.code)
      close()
      if (status === 'accepted') {
        if (found.scanned.kind === 'later') await checkKeptCode(client, person)
        router.push(`/people/${person.id}`)
      } else setSaid(`Asked ${person.name || '@' + person.handle}. Their chat opens once they say yes.`)
    } catch (err) {
      setProblem(problemOf(err))
    } finally {
      setBusy(false)
    }
  }

  if (!on) return <TurnOnChats />
  const person = found?.scanned.person
  return (
    <View style={{ gap: 14 }}>
      <Camera live={!!permission?.granted} onScanned={(t) => void onScanned(t)} />
      {permission && !permission.granted && !permission.canAskAgain ? (
        <Note icon="x" tone="warn">
          Talyvor needs the camera to scan a code. Turn it on in Settings.
        </Note>
      ) : null}
      {said ? <Note icon="check">{said}</Note> : null}
      {problem ? (
        <Note icon="x" tone="warn" testID="scan-problem">
          {problem}
        </Note>
      ) : null}
      {link ? (
        <LinkSheet
          code={link.code}
          pairing={link.pairing}
          onClose={close}
          onLinked={(device) => {
            close()
            setSaid(`Linked. ${device || 'That computer'} can read and send your chats now.`)
          }}
        />
      ) : null}
      {signInAsk ? (
        <SignInSheet
          ask={signInAsk}
          onClose={close}
          onDone={(words) => {
            close()
            setSaid(words)
          }}
        />
      ) : null}
      {agent ? (
        <ConnectAgentSheet
          code={agent.code}
          view={agent.view}
          onClose={close}
          onConnected={(out) => {
            close()
            router.push(`/agent-card/${out.agent.id}`)
          }}
        />
      ) : null}
      <BottomSheet visible={!!found} onClose={close} edge={false} testID="scan-found">
        {found && person ? (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <Headline style={{ flexShrink: 1, fontSize: 24 }}>{person.name || '@' + person.handle}</Headline>
              <MoneyLabel capability={HOME_MONEY} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
                <Text style={{ fontFamily: fonts.display, fontSize: 17, color: c.ink2 }}>{initials(person.name || person.handle)}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink }}>@{person.handle}</Text>
                {person.identity_checked ? <Checked words="Identity checked by Talyvor" testID="found-identity" small /> : null}
              </View>
            </View>
            {found.scanned.kind === 'match' ? <Checked words="Keys checked: this is their phone" testID="found-keys-checked" /> : null}
            {found.scanned.kind === 'mismatch' ? (
              <Note icon="x" tone="warn" testID="found-mismatch">
                {mismatchText(person.name || '@' + person.handle)}
              </Note>
            ) : null}
            {found.scanned.kind === 'later' ? <Body muted>Their keys are checked against this code when they say yes.</Body> : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {found.scanned.kind !== 'mismatch' ? (
                <View style={{ flex: 1 }}>
                  <Button primary icon="chat" label="Message" disabled={busy} onPress={() => void message()} />
                </View>
              ) : null}
              <View style={{ flex: 1 }}>
                <Button variant="secondary" label="Not now" onPress={close} />
              </View>
            </View>
          </View>
        ) : null}
      </BottomSheet>
    </View>
  )
}

export default function CodesScreen() {
  const params = useLocalSearchParams<{ tab?: string }>()
  const [tab, setTab] = useState<Tab>(params.tab === 'scan' ? 'scan' : 'mine')
  const [on, setOn] = useState<boolean | null>(null)

  useEffect(() => {
    void chatsOn().then(setOn, () => setOn(false))
  }, [])

  return (
    <Screen header={<CodesBar />}>
      <Tabs tab={tab} onTab={setTab} />
      {on === null ? null : tab === 'mine' ? <MyCode on={on} /> : <Scan on={on} />}
    </Screen>
  )
}
