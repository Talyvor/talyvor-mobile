import { BffError, type ApprovalChat, type ChatHook, type ChatKind } from '@talyvor/bff-client'
import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useCallback, useState } from 'react'
import { Text, View } from 'react-native'

import { CardTitle } from '@/components/account-requests'
import { Body, Button, Card, Chip, Field, Row, Toggle, useLoad } from '@/components/ui'
import { config } from '@/config'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// other-chats.tsx — B68.74, the phone's twin of the web's "Talyvor in other chats" (suite B68.66, apps/web/src/areas/
// lens/OtherChats.tsx), on You, with the same words. Claude, through Talyvor's connector, connected or not and the way to
// connect it; then Slack, Teams and Discord, each with what it gets (approvals, receipts, or both) and what it never gets,
// saved and removed through the BFF's /api/approval-chat (Lens B56.16 and B68.65). One way: nothing comes back from a
// chat, and every decision is made in Talyvor. One webhook per workspace, so saving one replaces whichever was saved; its
// address is typed once into a hidden field and what is drawn afterwards is Lens's answer, the kind and the host.
// B57.261 — drawn in Pocket as the web's B57.258 draws it: each row starts with its letter tile (You's 36 tile, as
// w-security draws a key's kind), a connected row wears the Connected chip at its end, and the never-gets line sits under
// the title, past the tile.

export const OTHER_CHATS_WORDS = {
  title: 'Talyvor in other chats',
  line: 'One way: these chats are told what you choose, and every decision is made in Talyvor, with your passkey or Face ID.',
  neverGets: 'Never gets a decision, a balance, an account number or a card.',
  reading: 'Reading your chats…',
  unreadSignIn: 'Slack, Teams and Discord can’t be read until you sign in again.',
  unread: 'Slack, Teams and Discord couldn’t be read just now.',
  notHere: 'This deployment doesn’t hold chat webhooks, so Slack, Teams and Discord aren’t available here.',
  notOnPlan: 'Slack, Teams and Discord approvals aren’t part of your plan.',
  seePlans: 'See plans',
  placeholder: 'Paste the incoming webhook’s address',
}

export const CHAT_NAMES: Record<ChatKind, string> = { slack: 'Slack', teams: 'Teams', discord: 'Discord' }
const KINDS: ChatKind[] = ['slack', 'teams', 'discord']

/** What a saved webhook is sent, in words. */
export function getsWords(h: Pick<ChatHook, 'approvals' | 'receipts'>): string {
  if (h.approvals && h.receipts) return 'approvals and receipts'
  return h.approvals ? 'approvals' : 'receipts'
}

/** Lens's sentence for a refused save or removal, as the screen says it. */
function refusal(err: unknown, nothing: string): string {
  if (err instanceof BffError && err.status === 401) return `${nothing}. Sign in again.`
  if (err instanceof BffError && err.status < 500 && err.sentence) {
    const s = err.sentence.replace(/^approvalchat: /, '')
    return `${s.charAt(0).toUpperCase()}${s.slice(1)}${s.endsWith('.') ? '' : '.'}`
  }
  return `${nothing}. You can try again.`
}

/** A row's 36 letter tile, as You's setting rows draw a key's kind. */
function LetterTile({ name }: { name: string }) {
  const { c } = useTheme()
  return (
    <View
      testID={`other-chats-tile-${name.toLowerCase()}`}
      style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink }}>{name.charAt(0)}</Text>
    </View>
  )
}

const connectedChip = (
  <Chip tone="good" dot>
    Connected
  </Chip>
)

/** Connect your AI is on the web's Settings; the phone opens it there. */
const openConnect = () => void WebBrowser.openBrowserAsync(`${config.bffUrl}/settings/connect`).catch(() => undefined)

function ClaudeRow() {
  const { client } = useSession()
  const load = useCallback(async () => (await client.connectedAssistants()).some((a) => /claude/i.test(a.name)), [client])
  const { data: connected, error, loading } = useLoad(load)
  const status = loading && connected === null ? ' · Reading…' : error ? ' · Couldn’t be read just now' : connected ? '' : ' · Not connected'
  return (
    <View testID="other-chats-claude">
      <Row
        first
        left={<LetterTile name="Claude" />}
        title="Claude"
        sub={`Through our connector${status}`}
        under={connected ? connectedChip : undefined}
        right={<Button small variant="secondary" label={connected ? 'Manage' : 'How to connect'} onPress={openConnect} />}
      />
    </View>
  )
}

function ChatRow({ kind, saved, canConnect, onChanged }: { kind: ChatKind; saved: ChatHook | null; canConnect: boolean; onChanged: () => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const name = CHAT_NAMES[kind]
  const mine = saved?.kind === kind ? saved : null
  const [mode, setMode] = useState<'idle' | 'editing' | 'removing'>('idle')
  const [typed, setTyped] = useState('')
  const [approvals, setApprovals] = useState(mine?.approvals ?? true)
  const [receipts, setReceipts] = useState(mine?.receipts ?? false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  const replaces = saved && saved.kind !== kind ? CHAT_NAMES[saved.kind] : null
  const ready = !!typed.trim() && (approvals || receipts) && !busy

  const run = async (work: () => Promise<unknown>, nothing: string) => {
    setBusy(true)
    setFailed('')
    try {
      await work()
      setTyped('')
      setMode('idle')
      onChanged()
    } catch (err) {
      setFailed(refusal(err, nothing))
    } finally {
      setBusy(false)
    }
  }
  const save = () => void run(() => client.saveApprovalChat(kind, typed.trim(), approvals, receipts), 'The webhook was not saved')
  const remove = () => void run(() => client.removeApprovalChat(), 'The webhook was not removed')

  return (
    <View testID={`other-chats-${kind}`} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingBottom: 12, gap: 8 }}>
      <Row
        first
        left={<LetterTile name={name} />}
        title={name}
        sub={mine ? `${mine.host} · gets ${getsWords(mine)}` : 'Not connected · can get approvals, receipts or both'}
        under={mine ? connectedChip : undefined}
      />
      {/* Under the title, past the letter tile. */}
      <View testID={`other-chats-${kind}-never`} style={{ paddingLeft: 48 }}>
        <Body muted>{OTHER_CHATS_WORDS.neverGets}</Body>
      </View>
      {mode === 'idle' && (canConnect || mine) ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {canConnect ? (
            <Button
              small
              variant="secondary"
              label={mine ? 'Change' : `Connect ${name}`}
              onPress={() => {
                setFailed('')
                setApprovals(mine?.approvals ?? true)
                setReceipts(mine?.receipts ?? false)
                setMode('editing')
              }}
            />
          ) : null}
          {mine ? (
            <Button
              small
              label="Remove"
              onPress={() => {
                setFailed('')
                setMode('removing')
              }}
            />
          ) : null}
        </View>
      ) : null}
      {mode === 'editing' ? (
        <View style={{ gap: 8 }}>
          <Field
            label={`${name} incoming webhook address`}
            value={typed}
            onChangeText={setTyped}
            placeholder={OTHER_CHATS_WORDS.placeholder}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            editable={!busy}
          />
          <Toggle label="Approvals" value={approvals} onValueChange={setApprovals} disabled={busy} />
          <Toggle label="Receipts" value={receipts} onValueChange={setReceipts} disabled={busy} />
          {replaces ? <Body>{`This replaces your ${replaces} webhook.`}</Body> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button small variant="primary" label={busy ? 'Saving…' : 'Save webhook'} disabled={!ready} onPress={save} />
            <Button
              small
              variant="secondary"
              label="Cancel"
              disabled={busy}
              onPress={() => {
                setTyped('')
                setFailed('')
                setMode('idle')
              }}
            />
          </View>
        </View>
      ) : mode === 'removing' ? (
        <View style={{ gap: 8 }}>
          <Body>{`Nothing more then goes to ${name}.`}</Body>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button small variant="danger" label={busy ? 'Removing…' : `Remove ${name} webhook`} disabled={busy} onPress={remove} />
            <Button small variant="secondary" label="Keep it" disabled={busy} onPress={() => setMode('idle')} />
          </View>
        </View>
      ) : null}
      {failed ? (
        <View accessibilityRole="alert">
          <Body>{failed}</Body>
        </View>
      ) : null}
    </View>
  )
}

/** You's card: Claude through the connector, then Slack, Teams and Discord, one way. */
export function OtherChats() {
  const { client } = useSession()
  const load = useCallback((): Promise<ApprovalChat | null> => client.approvalChat(), [client])
  const { data, error, loading, reload } = useLoad(load)

  return (
    <Card testID="other-chats">
      <CardTitle>{OTHER_CHATS_WORDS.title}</CardTitle>
      <Body muted>{OTHER_CHATS_WORDS.line}</Body>
      <ClaudeRow />
      {loading && data === null ? (
        <Body muted>{OTHER_CHATS_WORDS.reading}</Body>
      ) : error ? (
        <Body muted>{error instanceof BffError && error.status === 401 ? OTHER_CHATS_WORDS.unreadSignIn : OTHER_CHATS_WORDS.unread}</Body>
      ) : !data ? (
        <Body muted>{OTHER_CHATS_WORDS.notHere}</Body>
      ) : (
        <>
          {!data.on ? (
            <View testID="other-chats-plan" style={{ gap: 8 }}>
              <Body muted>{OTHER_CHATS_WORDS.notOnPlan}</Body>
              <Button small variant="secondary" label={OTHER_CHATS_WORDS.seePlans} onPress={() => router.push('/settings/plan')} />
            </View>
          ) : null}
          {KINDS.map((k) => (
            <ChatRow key={k} kind={k} saved={data.hook} canConnect={data.on} onChanged={reload} />
          ))}
        </>
      )}
    </Card>
  )
}
