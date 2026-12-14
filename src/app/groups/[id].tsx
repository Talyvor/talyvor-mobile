import { type Agent, BffError, type ChatCall, type ChatGroupInvite, type ChatGroupPerson, type ChatJoinRequest, type ChatPerson, type CurrencyAccount, formatMinor, type GiftDrop, type GiftDropDraft, refusalText, type RoomPotAdd } from '@talyvor/bff-client'
import * as Crypto from 'expo-crypto'
import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Share, Text, View } from 'react-native'

import { REPLY_POLL_MS } from '@/components/agent-thread'
import { KindLabel, PickCard, PickRow } from '@/components/chat-list'
import { Face } from '@/components/face'
import { AgentAsk, AgentHead } from '@/components/group-agent-ask'
import { type GiftAsk, GiftSheet } from '@/components/gift-drop'
import { type CallKind, callInProgress, GROUP_CALL_VIDEO_MAX, joinGroupCall, placeGroupCall } from '@/call'
import { PotCard, type PotPayee, PotSheet, type PotStep } from '@/components/group-pot'
import { agentsIn, CallInProgress, GroupComposer, GroupHeader, GroupThread, groupWho } from '@/components/group-thread'
import { Icon } from '@/components/icon'
import { BottomSheet } from '@/components/pay-sheet'
import { initials } from '@/components/person-thread'
import { Body, Button, Eyebrow, LoadState, Row, Screen } from '@/components/ui'
import { addAsker, addMyAgent, addToGroup, type GroupView, inviteLink, leaveGroup, markGroupRead, openGroupChat, removeFromGroup, sendGroupGift, sendGroupWords, setGroupRole, whoMayAskWords } from '@/group-chat'
import { dropGiftSigned, giftCard, giftExpiry, giftWords } from '@/gift-drop'
import { thisChatDevice } from '@/chat-device'
import { chatsOnThisPhone } from '@/person-chat'
import { moneyMoved } from '@/effects'
import { addToPotSigned, type GroupPot, moveWords, readGroupPot, splitCost, splitWords } from '@/group-pot'
import { forgetThisPhone, keyGone, keyGoneText, keysAvailable, phoneKey } from '@/keys'
import { useSession } from '@/session'
import { outcome } from '@/sound'
import { fonts, useTheme } from '@/theme'

// B68.43 — a group on the phone (CHAT-DESIGN.md section 8, screen 6, without the pot), opened by its MLS group id: read
// on the phone every few seconds while it is open, words encrypted on the phone before anything leaves it. The header
// opens the group's people: an admin adds and removes people, makes them admin, shares an invite link through the phone's
// share sheet and answers asks to join; only an agent's owner sees Add my agent. Lens decides who may: its no is shown.
// B57.272 — in Pocket: the header's picture wears the group's agent's face, and the People sheet is drawn in the
// person picker's rows.
// B68.86 — anyone in the group, admin or member, leaves it from the People sheet; the phone then keeps only "You left".
// B68.104 — each agent's row says who may ask it, "Waiting for an admin" until an admin approves it (Lens B68.102); an
// admin opens the agent's row to approve it for everyone or only its owner, and to change that any time.
// B57.289 — in Pocket: that sheet opens with the agent card's hero (its face, name, AI agent label and whose agent it is).
// B68.83 — Call in the header opens Voice or Video (Video while the group has up to 8 people) and rings everyone in the
// group; a call that rings or is on there is a centred line "Call in progress" with Join, from Lens's call record.
// B68.44 — the pot (screen 6), when the group's Room has one: under the header, and "The pot" from the money button. Add
// is signed on this phone after Face ID exactly as pay-a-person is, one key per add kept for its retry; Pay from the pot
// is the wallet's own payment; Split a cost is a message. Each move of the pot is a centred line from Lens's record.
// B68.46 — Gift drop, from the money button (in "The pot" when the group has one): a total in equal shares, signed once
// on this phone after Face ID over exactly Lens's challenge for it, one key per drop kept for its retry. The group is
// told the drop's id; each gift line is a card drawn from Lens's record, or its words when Lens has none here. Claim
// signs nothing: the claimer receives money.

const said = (err: unknown) => (err instanceof BffError ? refusalText(err) : err instanceof Error ? err.message : 'Nothing changed. Check your connection and try again.')

export default function GroupChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { client } = useSession()
  const { c } = useTheme()
  const [g, setG] = useState<GroupView | null>(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [people, setPeople] = useState(false)
  const [calls, setCalls] = useState<ChatCall[]>([])
  const [calling, setCalling] = useState(false)
  const [pot, setPot] = useState<GroupPot | null>(null)
  const [potStep, setPotStep] = useState<PotStep>(null)
  const [accounts, setAccounts] = useState<CurrencyAccount[]>([])
  const [canSign, setCanSign] = useState(false)
  const addKey = useRef<{ for: string; key: string } | null>(null)
  const payKey = useRef<{ for: string; key: string } | null>(null)
  const [giftOpen, setGiftOpen] = useState(false)
  const [gifts, setGifts] = useState<Record<string, GiftDrop>>({})
  const giftKey = useRef<{ for: string; draft: GiftDropDraft } | null>(null)

  // The accounts an add to the pot or a gift drop may leave, and whether this phone signs.
  const readMoney = useCallback(() => {
    void (async () => {
      const a = await client.moneyAccounts()
      setAccounts((a.accounts ?? []).filter((x) => x.status === 'open' && x.purpose === 'company'))
    })().catch(() => undefined)
    void phoneKey(client).then((k) => setCanSign(!!k?.here && keysAvailable()), () => setCanSign(false))
  }, [client])
  const readPot = useCallback(() => {
    void readGroupPot(client, id).then(setPot, () => undefined)
  }, [client, id])
  useEffect(() => {
    if (!chatsOnThisPhone()) return
    readPot()
    readMoney()
  }, [readPot, readMoney])

  // Lens's record of each gift line, read again with the thread so the shares left stay current. A line Lens has no
  // drop for here is drawn as its words.
  const giftLines = (g?.lines ?? []).filter((l) => l.said.t === 'gift').slice(-30)
  const giftsRead = giftLines.map((l) => l.key).join(' ')
  useEffect(() => {
    if (!giftLines.length) return
    for (const l of giftLines) {
      if (l.said.t !== 'gift') continue
      const drop = l.said.drop
      void client.giftDrop(drop).then(
        (record) => {
          const card = giftCard(record, id, l)
          setGifts((now) => {
            const next = { ...now }
            if (card) next[l.key] = card
            else delete next[l.key]
            return next
          })
        },
        (err) => {
          if (err instanceof BffError && err.status === 404)
            setGifts((now) => {
              const next = { ...now }
              delete next[l.key]
              return next
            })
        },
      )
    }
    // Read again on each read of the thread (g), for the gift lines it holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, id, g, giftsRead])

  const read = useCallback(async () => {
    try {
      const got = await openGroupChat(client, id)
      setG(got)
      setError('')
      void thisChatDevice()
        .then((me) => (me && got.you ? client.chatGroupCalls(me, id) : []))
        .then(setCalls, () => undefined)
      if (got.unread) await markGroupRead(id)
    } catch (err) {
      setError(said(err))
    }
  }, [client, id])

  useEffect(() => {
    if (!chatsOnThisPhone()) return
    const first = setTimeout(() => void read(), 0)
    const t = setInterval(() => void read(), REPLY_POLL_MS)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  }, [read])

  const send = async () => {
    const words = text.trim()
    if (!words || sending) return
    setSending(true)
    try {
      const line = await sendGroupWords(client, id, words)
      setG((now) => (now ? { ...now, lines: [...now.lines, line] } : now))
      setText('')
      setError('')
    } catch (err) {
      setError(said(err))
    } finally {
      setSending(false)
    }
  }

  const name = g?.name || 'Group'
  const potAccount = pot ? accounts.find((a) => a.currency === pot.view.pot.currency) : undefined
  const payees: PotPayee[] = g ? g.people.flatMap((p) => (p.person && !p.agent && !p.you ? [{ id: p.person, name: g.names[p.person] || 'Someone' }] : [])) : []
  const moves = (pot?.view.shares ?? []).map((s) => ({ key: `${s.kind}:${s.entry_id}`, at: s.created_at, words: moveWords(s) }))

  /** Add to the pot: pay-a-person's request without its `to`, signed on this phone after Face ID. One key per add, kept
   * for a retry of the same one so it is added once. */
  const addToPot = async (minor: number): Promise<string | void> => {
    if (!pot || !potAccount) return 'You have no open account to pay from.'
    const currency = pot.view.pot.currency
    const target = `${potAccount.id} ${minor}`
    if (addKey.current?.for !== target) addKey.current = { for: target, key: Crypto.randomUUID() }
    const add: RoomPotAdd = { amount_minor: minor, currency, account_id: potAccount.id, note: '', idempotency_key: addKey.current.key }
    let paid
    try {
      paid = await addToPotSigned(client, pot.room.id, add, `Add ${formatMinor(minor, currency)} to the pot`)
    } catch (err) {
      if (keyGone(err)) {
        await forgetThisPhone().catch(() => undefined)
        return keyGoneText
      }
      if (err instanceof BffError) outcome('refused')
      return err instanceof BffError ? refusalText(err) : 'Nothing was added.'
    }
    if (!paid) {
      readMoney()
      return 'Turn on Approve with Face ID on this phone first.'
    }
    addKey.current = null
    outcome('sent')
    moneyMoved('sent')
    setPotStep(null)
    readPot()
  }

  /** Pay from the pot: the wallet's own payment, under its rules. Lens decides who may. One key per payment, kept for a
   * retry of the same one so it is paid once. */
  const payFromPot = async (to: PotPayee, minor: number): Promise<string | void> => {
    if (!pot) return
    const target = `${to.id} ${minor}`
    if (payKey.current?.for !== target) payKey.current = { for: target, key: Crypto.randomUUID() }
    try {
      await client.payFromRoomPot(pot.room.id, { to: to.id, amount_minor: minor, currency: pot.view.pot.currency, note: '', idempotency_key: payKey.current.key })
    } catch (err) {
      if (err instanceof BffError) outcome('refused')
      return err instanceof BffError ? refusalText(err) : 'Nothing was paid.'
    }
    payKey.current = null
    outcome('sent')
    moneyMoved('sent')
    setPotStep(null)
    readPot()
  }

  /** Split a cost: the group is told each share. No money moves and nothing is signed. */
  const splitInPot = async (minor: number, what: string): Promise<string | void> => {
    if (!pot) return
    try {
      const line = await sendGroupWords(client, id, splitWords(minor, pot.view.pot.currency, what, splitCost(minor, pot)))
      setG((now) => (now ? { ...now, lines: [...now.lines, line] } : now))
    } catch (err) {
      return said(err)
    }
    setPotStep(null)
  }
  /** Gift drop: the drop as asked, signed on this phone after Face ID over Lens's challenge for exactly it, then the
   * group told its id. One key per drop, kept with the whole draft for a retry of the same one, so Lens drops it once. */
  const dropGift = async (ask: GiftAsk): Promise<string | void> => {
    const { account } = ask
    const target = `${account.id} ${ask.total_minor} ${ask.shares} ${ask.ms} ${ask.note}`
    if (giftKey.current?.for !== target)
      giftKey.current = {
        for: target,
        draft: { total_minor: ask.total_minor, currency: account.currency, shares: ask.shares, expires_at: giftExpiry(ask.ms), account_id: account.id, note: ask.note, idempotency_key: Crypto.randomUUID() },
      }
    const { draft } = giftKey.current
    let dropped
    try {
      dropped = await dropGiftSigned(client, id, draft, `Drop ${formatMinor(draft.total_minor, draft.currency)} as a gift`)
    } catch (err) {
      if (keyGone(err)) {
        await forgetThisPhone().catch(() => undefined)
        return keyGoneText
      }
      if (err instanceof BffError) outcome('refused')
      return err instanceof BffError ? refusalText(err) : 'Nothing was dropped.'
    }
    if (!dropped) {
      readMoney()
      return 'Turn on Approve with Face ID on this phone first.'
    }
    try {
      const line = await sendGroupGift(client, id, dropped.id, giftWords(draft))
      setG((now) => (now ? { ...now, lines: [...now.lines, line] } : now))
      const card = giftCard(dropped, id, line)
      if (card) setGifts((now) => ({ ...now, [line.key]: card }))
    } catch (err) {
      return `Your gift is dropped, but the group wasn’t told: ${said(err)}`
    }
    giftKey.current = null
    outcome('sent')
    setGiftOpen(false)
  }

  /** Claim a share: a payment from the sender to this person. Nothing is signed: the claimer receives money. */
  const claimGift = async (drop: string): Promise<string | void> => {
    let got
    try {
      got = await client.claimGiftDrop(drop)
    } catch (err) {
      if (err instanceof BffError) outcome('refused')
      return err instanceof BffError ? refusalText(err) : 'Nothing was claimed.'
    }
    setGifts((now) => Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v.id === drop ? { ...got.gift, mine: v.mine } : v])))
    outcome('moneyin')
    moneyMoved('in')
  }
  const others = g ? g.people.filter((p) => p.person && !p.agent && !p.you).length : 0

  const live = callInProgress(calls)
  // The group's people, agents aside: video is for a call of up to GROUP_CALL_VIDEO_MAX.
  const callers = g ? g.people.filter((p) => p.person && !p.agent).length : 0
  const call = (kind: CallKind) => {
    setCalling(false)
    placeGroupCall(async () => client, id, kind)
    router.push('/call')
  }
  const join = (callId: string) => {
    joinGroupCall(async () => client, id, callId)
    router.push('/call')
  }
  return (
    <Screen
      backdrop="calm"
      toEnd
      header={
        <View style={{ gap: 8 }}>
          <GroupHeader
            name={name}
            who={g ? groupWho(g) : ''}
            agent={g ? (agentsIn(g)[0] ?? null) : null}
            onPeople={g ? () => setPeople(true) : undefined}
            onCall={g?.you && !live ? () => setCalling(true) : undefined}
          />
          {g?.you && pot ? <PotCard g={pot} onAdd={() => setPotStep('add')} /> : null}
        </View>
      }
      footer={
        g && g.you ? (
          <GroupComposer
            name={name}
            text={text}
            onText={setText}
            sending={sending}
            onSend={() => void send()}
            currency={pot?.view.pot.currency ?? accounts[0]?.currency}
            onMoney={chatsOnThisPhone() ? () => (pot ? setPotStep('choose') : setGiftOpen(true)) : undefined}
            moneyLabel={pot ? undefined : 'Gift drop'}
            moneyIcon={pot ? undefined : 'gift'}
          />
        ) : undefined
      }>
      {chatsOnThisPhone() ? null : <Body muted>Encrypted chats need the Talyvor app on a phone.</Body>}
      <LoadState loading={chatsOnThisPhone() && !g && !error} error={null} />
      {g ? <GroupThread g={g} moves={moves} gifts={gifts} onClaim={claimGift} /> : null}
      {g?.you && live ? <CallInProgress onJoin={() => join(live.call_id)} /> : null}
      {g && !g.you ? <Body muted>You are not in this group any more.</Body> : null}
      {error ? <Body style={{ color: c.danger }}>{error}</Body> : null}
      {g ? <PeopleSheet open={people} onClose={() => setPeople(false)} g={g} onChanged={() => void read()} /> : null}
      {pot ? (
        <PotSheet step={potStep} onStep={setPotStep} g={pot} title={name} account={potAccount} canSign={canSign} payees={payees} onAdd={addToPot} onPay={payFromPot} onSplit={splitInPot} onGift={() => {
            setPotStep(null)
            setGiftOpen(true)
          }} />
      ) : null}
      <GiftSheet open={giftOpen} onClose={() => setGiftOpen(false)} accounts={accounts} currency={pot?.view.pot.currency} others={others} canSign={canSign} onDrop={dropGift} />
      <BottomSheet visible={calling} onClose={() => setCalling(false)} edge={false} testID="gchat-call">
        <View style={{ gap: 12 }}>
          <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
            Call {name}
          </Text>
          <View style={{ borderRadius: 18, paddingHorizontal: 16, paddingVertical: 2, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
            <Row first left={<CallMark kind="voice" />} title="Voice call" sub="End-to-end encrypted" right={<Icon name="chev" color={c.ink3} />} onPress={() => call('voice')} />
            {callers <= GROUP_CALL_VIDEO_MAX ? <Row left={<CallMark kind="video" />} title="Video call" sub="End-to-end encrypted" right={<Icon name="chev" color={c.ink3} />} onPress={() => call('video')} /> : null}
          </View>
          <Body muted>{callers <= GROUP_CALL_VIDEO_MAX ? 'A call rings on everyone’s phone in the group.' : `A call rings on everyone’s phone in the group. Video is for calls of up to ${GROUP_CALL_VIDEO_MAX} people.`}</Body>
        </View>
      </BottomSheet>
    </Screen>
  )
}

/** A Call sheet row's mark in its round 42 tile, as a person's chat draws it. */
function CallMark({ kind }: { kind: CallKind }) {
  const { c } = useTheme()
  return (
    <View testID={`call-pick-${kind}`} style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      <Icon name={kind === 'voice' ? 'call' : 'video'} color={c.ink} />
    </View>
  )
}

/** The group's people: each with their role; for an admin, what they may change; the invite link; Add my agent. */
function PeopleSheet({ open, onClose, g, onChanged }: { open: boolean; onClose: () => void; g: GroupView; onChanged: () => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const admin = g.you?.role === 'admin'
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [picked, setPicked] = useState<ChatGroupPerson | null>(null)
  const [adding, setAdding] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [contacts, setContacts] = useState<ChatPerson[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [invites, setInvites] = useState<ChatGroupInvite[]>([])
  const [asks, setAsks] = useState<ChatJoinRequest[]>([])

  const readMore = useCallback(async () => {
    void client.chatContacts().then((r) => setContacts(r.contacts ?? []), () => undefined)
    // Only the agent's owner sees Add my agent: the agents of the person's own workspace.
    void client.book().then((b) => setAgents((b.agents ?? []).filter((a) => !a.archived_at)), () => undefined)
    if (!admin) return
    const me = await thisChatDevice()
    if (!me) return
    void client.chatGroupInvites(me, g.group).then(setInvites, () => undefined)
    void client.chatJoinRequests(me, g.group).then(setAsks, () => undefined)
  }, [client, admin, g.group])
  useEffect(() => {
    if (open) void readMore()
  }, [open, readMore])

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    setNote('')
    try {
      await work()
      setNote(done ?? '')
      setPicked(null)
      setAdding(false)
      setLeaving(false)
      onChanged()
      void readMore()
    } catch (err) {
      setNote(said(err))
    } finally {
      setBusy(false)
    }
  }

  const share = () =>
    run(async () => {
      const me = await thisChatDevice()
      if (!me) throw new Error('Encrypted chats are not on for this phone yet.')
      const made = await client.createChatGroupInvite(me, g.group)
      if (!made.token) throw new Error('No link was made. Try again.')
      await Share.share({ message: `Join ${g.name || 'my group'} on Talyvor: ${inviteLink(made.token)}` })
    })

  const switchOff = (invite: ChatGroupInvite) =>
    run(async () => {
      const me = await thisChatDevice()
      if (me) await client.switchOffChatGroupInvite(me, g.group, invite.id)
    }, 'That link no longer works.')

  const decline = (ask: ChatJoinRequest) =>
    run(async () => {
      const me = await thisChatDevice()
      if (me) await client.declineChatJoinRequest(me, g.group, ask.id)
    })

  const inGroup = new Set(g.people.flatMap((p) => (p.person ? [p.person] : [])))
  const agentIds = new Set(g.people.flatMap((p) => (p.agent ? [p.agent.id] : [])))
  // Add my agent: an agent of this person's own that is not in the group yet.
  const mine = agents.filter((a) => !agentIds.has(a.id))
  const nameOf = (p: ChatGroupPerson) => (p.agent ? p.agent.name : p.you ? 'You' : (p.person && g.names[p.person]) || 'Someone')
  const ownerOf = (a: NonNullable<ChatGroupPerson['agent']>) => (g.you?.person && a.owner === g.you.person ? 'you' : a.owner_name || 'its owner')
  // The picked agent as the group was last read, so a change shows at once.
  const pickedAgent = picked?.agent ? (g.people.find((p) => p.agent?.id === picked.agent!.id)?.agent ?? picked.agent) : null
  const addable = contacts.filter((p) => !inGroup.has(p.id))
  const letters = (name: string) => <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink2 }}>{initials(name)}</Text>
  const mark = (icon: 'share' | 'users' | 'link') => <Icon name={icon} size={20} color={c.ink} />

  // B57.272 — in Pocket: the people are the person picker's rows in one card (SH.pickPerson), each with its role, and
  // what an admin may do are rows of their own in a card, as the agent card's rows (acard).
  return (
    <BottomSheet visible={open} onClose={onClose} edge={false} testID="gchat-people">
      <View style={{ gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
            {g.name || 'Group'}
          </Text>
          <Body muted>{`${g.people.length} in this group`}</Body>
        </View>
        <PickCard testID="gchat-people-card">
          {g.people.map((p, i) => {
            const line = p.agent ? `${p.agent.owner_name || 'Its owner'}’s agent · ${whoMayAskWords(p.agent.who_may_ask, ownerOf(p.agent))}` : p.role === 'admin' ? 'Admin' : 'Member'
            return (
              <PickRow
                key={p.agent?.id ?? p.person ?? `p${i}`}
                first={i === 0}
                picture={p.agent ? <Face agent={{ id: p.agent.id, name: p.agent.name }} size={40} /> : letters(nameOf(p))}
                title={nameOf(p)}
                line={line}
                label={`${nameOf(p)}, ${line}`}
                right={p.agent ? <KindLabel kind="agent" /> : undefined}
                onPress={admin && !p.you ? () => setPicked(p) : undefined}
              />
            )
          })}
        </PickCard>
        {admin && asks.length ? (
          <View testID="gchat-asks" style={{ gap: 8 }}>
            <Eyebrow>Asked to join</Eyebrow>
            <PickCard testID="gchat-asks-card">
              {asks.map((a, i) => (
                <PickRow
                  key={a.id}
                  first={i === 0}
                  picture={letters(a.person.name || a.person.handle)}
                  title={a.person.name || a.person.handle}
                  line={`@${a.person.handle}`}
                  label={`${a.person.name || a.person.handle}, @${a.person.handle}`}
                  right={
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <Button small label="Decline" disabled={busy} onPress={() => void decline(a)} />
                      <Button small primary label="Add" disabled={busy} onPress={() => void run(() => addAsker(client, g.group, a.person.id))} />
                    </View>
                  }
                />
              ))}
            </PickCard>
          </View>
        ) : null}
        {admin || mine.length ? (
          <PickCard testID="gchat-people-actions">
            {admin ? <PickRow first picture={mark('share')} title="Share an invite link" label="Share an invite link" disabled={busy} onPress={() => void share()} /> : null}
            {admin
              ? invites.map((v) => (
                  <PickRow key={v.id} first={false} picture={mark('link')} title="Switch off a link" line={`${v.used} of ${v.uses} used`} label={`Switch off a link · ${v.used} of ${v.uses} used`} disabled={busy} onPress={() => void switchOff(v)} />
                ))
              : null}
            {admin ? <PickRow first={false} picture={mark('users')} title="Add people" label="Add people" onPress={() => setAdding((a) => !a)} /> : null}
            {adding
              ? addable.length
                ? addable.map((p) => (
                    <PickRow
                      key={p.id}
                      first={false}
                      picture={letters(p.name || p.handle)}
                      title={p.name || p.handle}
                      line={p.identity_checked ? 'Identity checked' : `@${p.handle}`}
                      label={`Add ${p.name || p.handle}`}
                      right={<Icon name="plus" size={16} color={c.ink} />}
                      disabled={busy}
                      onPress={() => void run(() => addToGroup(client, g.group, [p.id]))}
                    />
                  ))
                : [<PickRow key="none" first={false} picture={mark('users')} title="Everyone in your contacts is here." label="Everyone in your contacts is here." />]
              : null}
            {mine.map((a, i) => (
              <PickRow
                key={a.id}
                first={!admin && i === 0}
                picture={<Face agent={{ id: a.id, name: a.name }} size={40} />}
                title={`Add my agent ${a.name}`}
                label={`Add my agent ${a.name}`}
                right={<Icon name="plus" size={16} color={c.ink} />}
                disabled={busy}
                onPress={() => void run(() => addMyAgent(client, g.group, a.id))}
              />
            ))}
          </PickCard>
        ) : null}
        {note ? <Body style={{ color: c.ink2 }}>{note}</Body> : null}
        {g.you ? <Button variant="danger" label="Leave the group" disabled={busy} onPress={() => setLeaving(true)} /> : null}
      </View>
      <BottomSheet visible={leaving} onClose={() => setLeaving(false)} edge={false} testID="gchat-leave">
        <View style={{ gap: 10 }}>
          <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 22, color: c.ink }}>
            {`Leave ${g.name || 'the group'}?`}
          </Text>
          <Body muted>Your phone forgets this group and its messages. Someone in it can add you again.</Body>
          <Button variant="danger" label="Leave" disabled={busy} onPress={() => void run(() => leaveGroup(client, g.group).then(onClose))} />
          <Button label="Not now" variant="outline" onPress={() => setLeaving(false)} />
          {note ? <Body style={{ color: c.danger }}>{note}</Body> : null}
        </View>
      </BottomSheet>
      <BottomSheet visible={!!picked} onClose={() => setPicked(null)} edge={false} testID="gchat-person">
        {picked ? (
          <View style={{ gap: 10 }}>
            {pickedAgent ? (
              <AgentHead agent={pickedAgent} line={`${pickedAgent.owner_name || 'Its owner'}’s agent`} />
            ) : (
              <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 22, color: c.ink }}>
                {nameOf(picked)}
              </Text>
            )}
            {picked.person && !picked.agent ? (
              picked.role === 'admin' ? (
                <Button label="Make a member" disabled={busy} onPress={() => void run(() => setGroupRole(client, g.group, picked.person!, 'member'))} />
              ) : (
                <Button label="Make admin" disabled={busy} onPress={() => void run(() => setGroupRole(client, g.group, picked.person!, 'admin'))} />
              )
            ) : null}
            {pickedAgent ? <AgentAsk client={client} group={g.group} agent={pickedAgent} owner={ownerOf(pickedAgent)} admin={admin} onChanged={onChanged} /> : null}
            <Button
              variant="danger"
              label="Remove from the group"
              disabled={busy}
              onPress={() => void run(() => removeFromGroup(client, g.group, picked.agent ? { agent: picked.agent.id } : { person: picked.person ?? undefined }))}
            />
            <Button label="Not now" variant="outline" onPress={() => setPicked(null)} />
            {note ? <Body style={{ color: c.danger }}>{note}</Body> : null}
          </View>
        ) : null}
      </BottomSheet>
    </BottomSheet>
  )
}
