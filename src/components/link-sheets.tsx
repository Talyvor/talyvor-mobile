import { BffError, refusalText, type AgentConnected, type AgentConnectView, type ChatWebPairing, type SignInAsk } from '@talyvor/bff-client'
import { useRef, useState } from 'react'
import { ScrollView, Text, useWindowDimensions, View } from 'react-native'

import { askRows, builtWords, connectAgent } from '../agent-connect'

import { biometricName } from '../keys'
import { askedWords, canSignIn, cancelSignIn, linkComputer, signIn, whereWords, type LinkCode } from '../link-and-sign-in'
import { useSession } from '../session'
import { fonts, useTheme } from '../theme'
import { SubHead } from './agent-services'
import { Facts } from './approval-card'
import { KindLabel } from './chat-list'
import { Icon, type IconName } from './icon'
import { BottomSheet } from './pay-sheet'
import { RowCard, SheetRow, SheetTitle } from './thread-services'
import { Body, Button, Note } from './ui'

// link-sheets.tsx — B68.59: screen 9's two sheets (CHAT-DESIGN.md section 8; texts-light.json sheet:linkDevice and
// sheet:signin), each with the approval sheet's tangerine edge, since each is a yes. Device, Where and Asked are what Lens
// saw of the asking device. Only the Face ID button signs (link-and-sign-in.ts); Not now closes and sends nothing.
// B57.276 — in Pocket: Device, Where and Asked in the rows' frosted card, and the first row's ringed tick (chat2.js).
// B68.61 — screen 10's sheet, Connect this agent? (texts-light.json sheet:connectAgent), from a scanned agent's code.
// B57.287 — in Pocket: the agent's round tile and who built it as chat2.js SH.connectAgent draws them.

const problemOf = (err: unknown) => (err instanceof BffError ? refusalText(err) : err instanceof Error ? err.message : 'Something went wrong. Nothing changed.')
const faceIcon = biometricName === 'Face ID' ? 'faceid' : 'key'

/** Runs one press at a time: a second tap while one is on its way sends nothing. */
function useOnce() {
  const sent = useRef(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const run = async (work: () => Promise<void>) => {
    if (sent.current) return
    sent.current = true
    setBusy(true)
    setProblem('')
    try {
      await work()
    } catch (err) {
      setProblem(problemOf(err))
    } finally {
      sent.current = false
      setBusy(false)
    }
  }
  return { busy, problem, run }
}

/** Link this computer?: the device that asked, what it can and can't do, and Link with Face ID. */
export function LinkSheet({ code, pairing, onClose, onLinked }: { code: LinkCode; pairing: ChatWebPairing; onClose: () => void; onLinked: (device: string) => void }) {
  const { client } = useSession()
  const once = useOnce()
  return (
    <BottomSheet visible onClose={onClose} testID="link-sheet">
      <View style={{ gap: 12 }}>
        <SheetTitle>Link this computer?</SheetTitle>
        <Facts
          on="card"
          testID="link-facts"
          rows={[
            ['Device', pairing.device || 'Not known'],
            ['Where', whereWords(pairing.where)],
            ['Asked', askedWords(pairing.asked_at)],
          ]}
        />
        <RowCard testID="link-rows">
          <SheetRow first icon="approvals" title="It can read and send your chats" line="They stay encrypted. Its keys stay in that browser" />
          <SheetRow icon="key" title="It approves with its own passkey" line={`Never with this phone’s ${biometricName === 'Face ID' ? 'Face ID' : 'fingerprint'}`} />
          <SheetRow icon="x" title="It can’t restore your backup" line="And it can’t be your only device" />
        </RowCard>
        {once.problem ? (
          <Note icon="x" tone="warn" testID="link-problem">
            {once.problem}
          </Note>
        ) : null}
        <Button
          primary
          icon={faceIcon}
          label={`Link with ${biometricName}`}
          disabled={once.busy}
          hint="Linking…"
          testID="link-yes"
          onPress={() =>
            void once.run(async () => {
              await linkComputer(client, code)
              onLinked(pairing.device)
            })
          }
        />
        <Button variant="secondary" label="Not now" testID="link-not-now" onPress={onClose} />
        <Body muted style={{ fontSize: 13.5 }}>
          You see every linked device in You, Security, and you can unlink it there at any time.
        </Body>
      </View>
    </BottomSheet>
  )
}

/** Sign in to <site>?: the device that asked, what the site gets and never gets, and Sign in with Face ID. */
export function SignInSheet({ ask, onClose, onDone }: { ask: SignInAsk; onClose: () => void; onDone: (said: string) => void }) {
  const { client } = useSession()
  const once = useOnce()
  const signable = canSignIn(ask)
  return (
    <BottomSheet visible onClose={onClose} testID="signin-sheet">
      <View style={{ gap: 12 }}>
        <SheetTitle>{`Sign in to ${ask.site}?`}</SheetTitle>
        <Body muted>{`${ask.host} asks to sign you in with Talyvor.`}</Body>
        <Facts
          on="card"
          testID="signin-facts"
          rows={[
            ['Device', ask.device || 'Not known'],
            ['Where', whereWords(ask.where)],
            ['Asked', askedWords(ask.asked_at)],
          ]}
        />
        <SubHead>{`${ask.site} gets`}</SubHead>
        <RowCard testID="signin-gets">
          <SheetRow first icon="user" title="Your name" line={ask.gets.name || 'You haven’t chosen one yet'} />
          <SheetRow icon="shield" title="That you are a checked adult" line="Yes or no, never your documents" />
        </RowCard>
        <SubHead>{`${ask.site} never gets`}</SubHead>
        <RowCard testID="signin-never">
          <SheetRow first icon="x" title="Your balance, your payments or your chats" line="And not your phone number" />
        </RowCard>
        {!ask.gets.name ? <Body muted>{`Choose your name in My code first: ${ask.site} gets it.`}</Body> : null}
        {!ask.redirect_uri ? <Body muted>This sign-in can’t be finished on this phone yet. Nothing was shared.</Body> : null}
        {once.problem ? (
          <Note icon="x" tone="warn" testID="signin-problem">
            {once.problem}
          </Note>
        ) : null}
        {signable ? (
          <Button
            primary
            icon={faceIcon}
            label={`Sign in with ${biometricName}`}
            disabled={once.busy}
            hint="Signing in…"
            testID="signin-yes"
            onPress={() =>
              void once.run(async () => {
                await signIn(client, ask)
                onDone(`Signed in to ${ask.site}. Go back to the computer.`)
              })
            }
          />
        ) : null}
        <Button
          variant="secondary"
          label="Cancel"
          disabled={once.busy}
          testID="signin-cancel"
          onPress={() =>
            void once.run(async () => {
              await cancelSignIn(client, ask)
              onDone(`${ask.site} was told no. Nothing was shared.`)
            })
          }
        />
      </View>
    </BottomSheet>
  )
}

/** B57.287 — the reference's `.av.md`: the agents mark in a 56 round tile on the sheet's cloud-2, since the agent has no
 * face until it is connected. Its own component, so it reads the sheet's surface. */
function AgentTile() {
  const { c } = useTheme()
  return (
    <View testID="connect-face" style={{ width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      <Icon name="agents" size={20} color={c.ink} />
    </View>
  )
}

const ASK_ICONS: Record<AgentConnectView['asks'][number]['kind'], IconName> = { account: 'wallet', card: 'card', pay: 'sliders', read_chats: 'chat' }

/** Connect this agent?: the agent with its label, who built it and what runs it, exactly what it asks for and never gets,
 * what its builder learns, and Connect with Face ID, which signs exactly Lens's challenge for this code. */
export function ConnectAgentSheet({ code, view, onClose, onConnected }: { code: string; view: AgentConnectView; onClose: () => void; onConnected: (out: AgentConnected) => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const once = useOnce()
  // The sheet scrolls inside the window on a short phone, so its title and Close stay on screen.
  const { height } = useWindowDimensions()
  return (
    <BottomSheet visible onClose={onClose} testID="connect-sheet">
      <ScrollView style={{ maxHeight: height - 96 }} contentContainerStyle={{ gap: 12 }}>
        <SheetTitle>Connect this agent?</SheetTitle>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <AgentTile />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ flexShrink: 1, fontFamily: fonts.uiBold, fontSize: 17, color: c.ink }}>{view.name}</Text>
              <KindLabel kind="agent" />
            </View>
            <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink2 }}>{builtWords(view)}</Text>
          </View>
        </View>
        <SubHead>It asks for</SubHead>
        <RowCard testID="connect-asks">
          {askRows(view.asks).map((r, i) => (
            <SheetRow key={r.kind} first={i === 0} icon={ASK_ICONS[r.kind]} title={r.title} line={r.line} />
          ))}
        </RowCard>
        <SubHead>It never gets</SubHead>
        <RowCard testID="connect-never">
          <SheetRow first icon="x" title={`Your own balance, your other agents or your ${biometricName === 'Face ID' ? 'Face ID' : 'fingerprint'}`} line="It becomes your agent. It takes money instructions only from you" />
        </RowCard>
        {view.builder_sees.includes('account_name') && view.built_by ? (
          <Body muted style={{ fontSize: 13.5 }}>{`${view.built_by} sees your account’s name when it takes ${view.name}’s key.`}</Body>
        ) : null}
        {once.problem ? (
          <Note icon="x" tone="warn" testID="connect-problem">
            {once.problem}
          </Note>
        ) : null}
        <Button
          primary
          icon={faceIcon}
          label={`Connect with ${biometricName}`}
          disabled={once.busy}
          hint="Connecting…"
          testID="connect-yes"
          onPress={() => void once.run(async () => onConnected(await connectAgent(client, code, view)))}
        />
        <Button variant="secondary" label="Not now" disabled={once.busy} testID="connect-not-now" onPress={onClose} />
      </ScrollView>
    </BottomSheet>
  )
}
