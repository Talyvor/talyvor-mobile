import { amountMinor, type CurrencyAccount, formatMinor, type MoneyStatementLine } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'

import type { PaidRecord } from '../chat-money'
import { biometricName } from '../keys'
import type { Said } from '../person-chat'
import { fonts, useTheme } from '../theme'
import { AmountPad, shownAmount } from './amount-pad'
import { CardTop, cardWhen, Solid } from './agent-thread'
import { HOME_MONEY } from './home'
import { Icon, type IconName } from './icon'
import { MoneyLabel } from './money-label'
import { BottomSheet } from './pay-sheet'
import { Press } from './press'
import { when } from '../activity'
import { Facts } from './approval-card'
import { Money } from './money'
import { Body, Button, Card, Chip } from './ui'

// B68.31 — money in a chat with a person (CHAT-DESIGN.md section 8, screens 4 and 5; the reference's chatMoney, chatAmt,
// payCard and reqCard): "Money with [name]" with Send, Request and Split, each asking one amount; the payment card drawn
// from Lens's record of the payment; and the smaller request card.

const first = (name: string) => name.split(/\s+/)[0] || name

/** The currency as the reference's sheet names a balance: "From your US dollar balance". */
const CURRENCY_NAME: Record<string, string> = { USD: 'US dollar', EUR: 'Euro', GBP: 'British pound', USDC: 'USDC', EURC: 'EURC' }

export type MoneyKind = 'send' | 'ask' | 'split'

/** What the sheet opens on: the three choices, or one of them with an amount already in it (paying a request). */
export type MoneyStart = { kind: MoneyKind; typed?: string; ask?: string } | null

/** A payment in the chat, drawn from Lens's record of it: YOU SENT and Delivered on my side, SENT TO YOU and Received on
 * theirs, the amount, the note, when, "Never hidden from Talyvor" and Receipt. */
export function PaidCard({ record, mine }: { record: PaidRecord; mine: boolean }) {
  const { c } = useTheme()
  const { line } = record
  const amount = formatMinor(Math.abs(line.amount_minor), record.currency)
  return (
    <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '100%' }}>
      <Solid width={318} testID={mine ? 'pchat-paid-mine' : 'pchat-paid-theirs'}>
        <CardTop icon={mine ? 'send' : 'arrowDown'} words={mine ? 'YOU SENT' : 'SENT TO YOU'} chip={mine ? 'Delivered' : 'Received'} tone="good" />
        <Text style={{ fontFamily: fonts.display, fontSize: 28, letterSpacing: -0.84, color: c.ink, fontVariant: ['tabular-nums'], marginTop: 4 }}>{amount}</Text>
        {line.memo ? <Text style={{ fontFamily: fonts.ui, fontSize: 14.5, color: c.ink2 }}>{line.memo}</Text> : null}
        <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3 }}>{cardWhen(line.at).replace(/^today/, 'Today').replace(/^yesterday/, 'Yesterday')}</Text>
        <View style={{ borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: c.line, marginTop: 8, paddingTop: 10, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="eye" size={16} color={c.ink2} />
          <Text style={{ flex: 1, fontFamily: fonts.uiMedium, fontSize: 13, color: c.ink2 }}>Never hidden from Talyvor</Text>
          <Press
            kind="row"
            accessibilityRole="link"
            accessibilityLabel={`${mine ? 'You sent' : 'Sent to you'} ${amount}. Open the receipt`}
            hitSlop={8}
            onPress={() => router.push({ pathname: '/payments/[entry]', params: { entry: line.entry_id, at: line.at, account: record.account } })}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
            <Text style={{ fontFamily: fonts.uiBold, fontSize: 13, color: c.ink }}>Receipt</Text>
            <Icon name="chev" size={14} color={c.ink} />
          </Press>
        </View>
      </Solid>
    </View>
  )
}

/** A request, the smaller card: YOU ASKED DANA or DANA ASKED YOU, Waiting, Paid or Declined, the amount and what it is
 * for. One of theirs still waiting opens Send with its amount. */
export function AskCard({ said, mine, name, state, onPay }: { said: Extract<Said, { t: 'ask' }>; mine: boolean; name: string; state: 'wait' | 'paid' | 'declined'; onPay?: () => void }) {
  const { c } = useTheme()
  const n = first(name)
  const [chip, tone] = { wait: ['Waiting', 'plain'], paid: ['Paid', 'good'], declined: ['Declined', 'bad'] }[state] as [string, 'plain' | 'good' | 'bad']
  const after = state === 'wait' ? `${mine ? n : 'You'} ${mine ? 'pays' : 'pay'} with ${biometricName}` : state === 'paid' && !mine ? `paid by you with ${biometricName}` : ''
  const line = [said.note, after].filter(Boolean).join(' · ')
  const card = (
    <Solid width={300} testID={mine ? 'pchat-ask-mine' : 'pchat-ask-theirs'}>
      <CardTop icon="arrowDown" words={mine ? `YOU ASKED ${n.toUpperCase()}` : `${n.toUpperCase()} ASKED YOU`} chip={chip} tone={tone} />
      <Text style={{ fontFamily: fonts.display, fontSize: 26, color: c.ink, fontVariant: ['tabular-nums'], marginTop: 4 }}>{formatMinor(said.amount_minor, said.currency)}</Text>
      {line ? <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3 }}>{line}</Text> : null}
    </Solid>
  )
  return (
    <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '100%' }}>
      {onPay && !mine && state === 'wait' ? (
        <Press kind="row" accessibilityRole="button" accessibilityLabel={`${n} asked you for ${formatMinor(said.amount_minor, said.currency)}. Pay or decline`} onPress={onPay}>
          {card}
        </Press>
      ) : (
        card
      )}
    </View>
  )
}

function Choice({ icon, words, sub, onPress, strong }: { icon: IconName; words: string; sub: string; onPress: () => void; strong?: boolean }) {
  const { c } = useTheme()
  return (
    <Press kind="row" accessibilityRole="button" accessibilityLabel={words} onPress={onPress}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: strong ? c.primary : c.cloud }}>
          <Icon name={icon} size={20} color={strong ? c.onPrimary : c.ink} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>{words}</Text>
          <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3 }}>{sub}</Text>
        </View>
        <Icon name="chev" size={18} color={c.ink3} />
      </View>
    </Press>
  )
}

/** "Money with [name]": Send, Request and Split, then one amount. Send goes through `onSend` (today's pay-a-person, with
 * Face ID); Request and Split through `onAsk`, which moves nothing. Each answers a refusal in words, or nothing. */
export function ChatMoneySheet({
  start,
  onClose,
  name,
  account,
  canSign,
  held,
  onSend,
  onAsk,
  onDecline,
}: {
  start: MoneyStart | 'choose'
  onClose: () => void
  name: string
  /** the account a payment leaves, and whose currency a request asks in */
  account: CurrencyAccount | undefined
  /** approving on this phone is on */
  canSign: boolean
  held?: string
  onSend: (minor: number, currency: string, ask?: string) => Promise<string | void>
  onAsk: (minor: number, currency: string, note: string) => Promise<string | void>
  onDecline: (ask: string) => Promise<string | void>
}) {
  const { c } = useTheme()
  const n = first(name)
  const [kind, setKind] = useState<MoneyKind | null>(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState('')
  const ask = start && start !== 'choose' ? start.ask : undefined
  // Opened afresh: on its three choices, or on the one it was opened for.
  const [openedOn, setOpenedOn] = useState<MoneyStart | 'choose'>(null)
  if (openedOn !== start) {
    setOpenedOn(start)
    setKind(start && start !== 'choose' ? start.kind : null)
    setTyped(start && start !== 'choose' ? (start.typed ?? '') : '')
    setRefusal('')
  }
  const currency = account?.currency ?? ''
  const minor = currency ? amountMinor(typed, currency) : null
  const total = minor !== null ? formatMinor(minor, currency) : ''
  const half = minor !== null ? formatMinor(Math.round(minor / 2), currency) : ''
  const over = kind === 'send' && account && minor !== null && minor > account.live_minor

  const go = async (work: () => Promise<string | void>) => {
    setBusy(true)
    setRefusal('')
    try {
      const no = await work()
      if (no) setRefusal(no)
    } finally {
      setBusy(false)
    }
  }

  const head = kind
    ? {
        send: [`Send to ${n}`, account ? `From your ${CURRENCY_NAME[currency] ?? currency} balance. It holds ${formatMinor(account.live_minor, currency)}.` : ''],
        ask: [`Request from ${n}`, `${n} sees it in this chat and pays with one look.`],
        split: [`Split with ${n}`, `The whole bill. ${n} is asked for half: ${half || formatMinor(0, currency)}.`],
      }[kind]
    : [`Money with ${n}`, '']
  const label =
    kind === 'send' ? `Send ${total} with ${biometricName}` : kind === 'ask' ? `Request ${total}` : kind === 'split' ? `Ask ${n} for ${half}` : ''
  const none = minor === null || minor <= 0

  return (
    <BottomSheet visible={start !== null} onClose={() => !busy && onClose()} testID="pchat-money" edge={false}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={{ flexShrink: 1, fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
          {head[0]}
        </Text>
        <MoneyLabel capability={HOME_MONEY} />
      </View>
      {!kind ? (
        <View>
          <Choice icon="send" strong words="Send" sub={`${n} has it in seconds`} onPress={() => setKind('send')} />
          <Choice icon="arrowDown" words="Request" sub={`${n} pays with one look`} onPress={() => setKind('ask')} />
          <Choice icon="swap" words="Split" sub="Halve a bill between the two of you" onPress={() => setKind('split')} />
        </View>
      ) : !account ? (
        <Body muted>You have no open account to pay from.</Body>
      ) : (
        <View style={{ gap: 10 }}>
          {head[1] ? <Body muted>{head[1]}</Body> : null}
          <Text
            accessibilityLabel={`Amount in ${currency}`}
            accessibilityLiveRegion="polite"
            adjustsFontSizeToFit
            numberOfLines={1}
            style={{ fontFamily: fonts.display, fontSize: 54, lineHeight: 62, textAlign: 'center', color: typed ? c.ink : c.ink3, fontVariant: ['tabular-nums'] }}>
            {shownAmount(typed, currency)}
          </Text>
          {over ? (
            <View accessibilityRole="alert" style={{ flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="x" size={16} color={c.danger} />
              <Body style={{ color: c.danger }}>That is more than this account holds</Body>
            </View>
          ) : null}
          <AmountPad typed={typed} currency={currency} onType={setTyped} />
          {kind === 'send' && !canSign ? (
            <>
              <Body muted>{`Turn on Approve with ${biometricName} on this phone first: Talyvor asks for ${biometricName} before each payment from this phone.`}</Body>
              <Button
                primary
                label="Approvals on this phone"
                onPress={() => {
                  onClose()
                  router.push('/approvals')
                }}
              />
            </>
          ) : (
            <Button
              primary
              icon={kind === 'send' ? 'faceid' : undefined}
              label={busy ? (kind === 'send' ? 'Sending…' : 'Asking…') : label}
              disabled={busy || none || !!over || (kind === 'send' && held !== undefined)}
              hint={busy ? 'Sending…' : kind === 'send' && held ? held : 'Add an amount first.'}
              onPress={() => void go(() => (kind === 'send' ? onSend(minor!, currency, ask) : onAsk(kind === 'split' ? Math.round(minor! / 2) : minor!, currency, kind === 'split' ? `Half of ${total}` : '')))}
            />
          )}
          {ask ? <Button variant="secondary" label="Decline" disabled={busy} hint="Sending…" onPress={() => void go(() => onDecline(ask))} /> : null}
          {refusal ? <Body style={{ color: c.danger }}>{refusal}</Body> : null}
        </View>
      )}
    </BottomSheet>
  )
}

/** A payment to or from a person as its receipt: Delivered or Received, the amount, who, the note and when, and that
 * it is never hidden from Talyvor. */
export function PersonPaymentReceipt({ line, currency }: { line: MoneyStatementLine; currency: string }) {
  const out = line.amount_minor < 0
  return (
    <Card white>
      <View testID="person-payment-receipt" style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row' }}>
          <Chip tone="good">{out ? 'Delivered' : 'Received'}</Chip>
        </View>
        <View style={{ gap: 4 }}>
          <Money minor={Math.abs(line.amount_minor)} currency={currency} size={44} />
          <Body>{`${out ? 'to' : 'from'} ${line.counterparty || 'a person on Talyvor'}`}</Body>
        </View>
        <Facts
          testID="person-payment-facts"
          rows={[
            ...(line.memo ? ([['Note', line.memo]] as [string, string][]) : []),
            ['When', when(line.at)],
          ]}
        />
        <Body muted>Never hidden from Talyvor</Body>
      </View>
    </Card>
  )
}
