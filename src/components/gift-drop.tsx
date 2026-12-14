import { amountMinor, type CurrencyAccount, formatMinor, type GiftDrop } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { GIFT_UNTIL, giftShare, giftUntil } from '../gift-drop'
import { biometricName } from '../keys'
import { fonts, useTheme } from '../theme'
import { AmountPad, shownAmount } from './amount-pad'
import { Facts } from './approval-card'
import { CURRENCY_NAME, MCard, MHead } from './chat-money'
import { HOME_MONEY } from './home'
import { Icon } from './icon'
import { MoneyLabel } from './money-label'
import { BottomSheet } from './pay-sheet'
import { Press } from './press'
import { Body, Button, Field } from './ui'

// B68.46 — a gift drop in a group on the phone (Lens B68.42). The card in the thread is drawn from Lens's record: the
// total, each share, the shares left, until when, and Claim for a person who may claim one now. The sheet from the money
// button drops one: a total in equal shares, until when, signed once with Face ID.

/** The drop in the thread, a solid card on the side of whoever dropped it. onClaim answers a refusal in words, or nothing. */
export function GiftCard({ drop, onClaim }: { drop: GiftDrop; onClaim: (id: string) => Promise<string | void> }) {
  const { c } = useTheme()
  const busy = useRef(false)
  const [claiming, setClaiming] = useState(false)
  const [refusal, setRefusal] = useState('')
  const share = formatMinor(drop.share_minor, drop.currency)
  const empty = drop.shares_left <= 0
  const [chip, tone] = drop.claimed
    ? (['Claimed', 'good'] as const)
    : drop.expired
      ? (['Expired', 'bad'] as const)
      : empty
        ? (['All claimed', 'good'] as const)
        : (['Open', 'wait'] as const)
  const said = drop.claimed
    ? `You claimed ${share}.`
    : drop.mine
      ? 'Your gift. The people here claim it.'
      : drop.expired
        ? 'This gift has expired.'
        : empty
          ? 'Every share has been claimed.'
          : ''
  const claim = async () => {
    if (busy.current) return
    busy.current = true
    setClaiming(true)
    setRefusal('')
    try {
      const no = await onClaim(drop.id)
      if (no) setRefusal(no)
    } finally {
      busy.current = false
      setClaiming(false)
    }
  }
  return (
    <View style={{ alignSelf: drop.mine ? 'flex-end' : 'flex-start', maxWidth: '100%' }}>
      <MCard testID="gchat-gift">
        <MHead icon="gift" words="GIFT DROP" chip={chip} tone={tone} chipTestID="gchat-gift-chip" />
        <Text testID="gchat-gift-total" style={{ fontFamily: fonts.display, fontSize: 28, letterSpacing: -0.84, color: c.ink, fontVariant: ['tabular-nums'], marginTop: 7, marginBottom: 2 }}>
          {formatMinor(drop.total_minor, drop.currency)}
        </Text>
        <Text style={{ fontFamily: fonts.ui, fontSize: 14.5, color: c.ink2 }}>{`From ${drop.mine ? 'you' : drop.from} · ${share} each`}</Text>
        {drop.note ? <Text style={{ fontFamily: fonts.ui, fontSize: 14.5, color: c.ink }}>{drop.note}</Text> : null}
        <Text testID="gchat-gift-left" style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink3 }}>
          {`${drop.shares_left} of ${drop.shares} left · ${giftUntil(drop.expires_at)}`}
        </Text>
        {drop.may_claim && !drop.mine ? (
          <View style={{ marginTop: 10 }}>
            <Button primary icon="gift" label={claiming ? 'Claiming…' : `Claim ${share}`} disabled={claiming} hint={claiming ? 'Claiming…' : undefined} onPress={() => void claim()} />
          </View>
        ) : said ? (
          <Text style={{ fontFamily: fonts.uiMedium, fontSize: 13, color: c.ink2, marginTop: 4 }}>{said}</Text>
        ) : null}
        {refusal ? <Text style={{ fontFamily: fonts.ui, fontSize: 13, color: c.danger, marginTop: 6 }}>{refusal}</Text> : null}
        {/* B57.284 — the payment card's foot (PaidCard): every payment in a chat says it is never hidden. */}
        <View style={{ borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: c.line, marginTop: 8, paddingTop: 8, paddingBottom: 9, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon name="eye" size={16} color={c.ink2} />
          <Text style={{ flex: 1, fontFamily: fonts.uiMedium, fontSize: 13, color: c.ink2 }}>Never hidden from Talyvor</Text>
        </View>
      </MCard>
    </View>
  )
}

/** What the sheet asks Lens to drop: the account it pays from, the total, the shares, how long, the note. */
export type GiftAsk = { account: CurrencyAccount; total_minor: number; shares: number; ms: number; note: string }

/** "Gift drop": one total in equal shares for the people here, until when, signed once with Face ID. onDrop answers a
 * refusal in words, or nothing. */
export function GiftSheet({
  open,
  onClose,
  accounts,
  currency: preferred,
  others,
  canSign,
  onDrop,
}: {
  open: boolean
  onClose: () => void
  /** the open accounts of mine a drop may pay from */
  accounts: readonly CurrencyAccount[]
  /** the currency to start in: the pot's, when the group has one */
  currency?: string
  /** how many other people are in the group: the most shares */
  others: number
  canSign: boolean
  onDrop: (ask: GiftAsk) => Promise<string | void>
}) {
  const { c } = useTheme()
  const usable = accounts.filter((a) => a.currency in CURRENCY_NAME && a.currency !== 'EURC')
  const most = Math.max(1, others)
  const [cur, setCur] = useState('')
  const [typed, setTyped] = useState('')
  const [shares, setShares] = useState(most)
  const [until, setUntil] = useState(GIFT_UNTIL.length - 1)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState('')
  const [wasOpen, setWasOpen] = useState(false)
  if (wasOpen !== open) {
    setWasOpen(open)
    setCur('')
    setTyped('')
    setShares(most)
    setUntil(GIFT_UNTIL.length - 1)
    setNote('')
    setRefusal('')
  }
  const account = usable.find((a) => a.currency === cur) ?? usable.find((a) => a.currency === preferred) ?? usable[0]
  const currency = account?.currency ?? preferred ?? 'USD'
  const minor = amountMinor(typed, currency)
  const n = Math.min(shares, most)
  const each = minor !== null ? giftShare(minor, n) : 0
  const none = minor === null || minor <= 0 || each < 1
  const over = !!account && minor !== null && minor > account.live_minor
  const total = minor !== null ? formatMinor(minor, currency) : ''

  const drop = async () => {
    if (!account || none) return
    setBusy(true)
    setRefusal('')
    try {
      const no = await onDrop({ account, total_minor: minor!, shares: n, ms: GIFT_UNTIL[until]!.ms, note: note.trim() })
      if (no) setRefusal(no)
    } finally {
      setBusy(false)
    }
  }

  const pill = (key: string, words: string, on: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityLabel={words}
      accessibilityState={{ checked: on }}
      disabled={busy}
      onPress={onPress}
      style={{ flex: 1, height: 48, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? c.ink : c.tint }}>
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: on ? c.page : c.ink2 }}>{words}</Text>
    </Pressable>
  )
  const step = (words: string, icon: 'plus' | 'minus', to: number) => (
    <Press
      kind="round"
      accessibilityRole="button"
      accessibilityLabel={words}
      accessibilityState={{ disabled: busy || to < 1 || to > most }}
      disabled={busy || to < 1 || to > most}
      onPress={() => setShares(to)}
      radius={22}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.tint, opacity: to < 1 || to > most ? 0.4 : 1 }}>
      <Icon name={icon} size={18} color={c.ink} />
    </Press>
  )

  return (
    <BottomSheet visible={open} onClose={() => !busy && onClose()} testID="gchat-gift-sheet" edge={false}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={{ flexShrink: 1, fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
          Gift drop
        </Text>
        <MoneyLabel capability={HOME_MONEY} />
      </View>
      {!account ? (
        <Body muted>You have no open account to drop a gift from.</Body>
      ) : (
        <View style={{ gap: 10 }}>
          <Body muted>{`From your ${CURRENCY_NAME[currency] ?? currency} balance. It holds ${formatMinor(account.live_minor, currency)}.`}</Body>
          {usable.length > 1 ? (
            <View accessibilityRole="radiogroup" accessibilityLabel="Currency" testID="gchat-gift-currency" style={{ flexDirection: 'row', gap: 6, padding: 2 }}>
              {usable.map((a) => pill(a.id, a.currency, a.currency === currency, () => setCur(a.currency)))}
            </View>
          ) : null}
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
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <Body>Shares</Body>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              {step('One share fewer', 'minus', n - 1)}
              <Text testID="gchat-gift-shares" accessibilityLabel={`${n} ${n === 1 ? 'share' : 'shares'}`} style={{ minWidth: 28, textAlign: 'center', fontFamily: fonts.display, fontSize: 22, color: c.ink, fontVariant: ['tabular-nums'] }}>
                {n}
              </Text>
              {step('One share more', 'plus', n + 1)}
            </View>
          </View>
          <View accessibilityRole="radiogroup" accessibilityLabel="Open for" testID="gchat-gift-until" style={{ flexDirection: 'row', gap: 6, padding: 2 }}>
            {GIFT_UNTIL.map((u, i) => pill(u.words, u.words, i === until, () => setUntil(i)))}
          </View>
          <Field label="Note" placeholder="For the trip" maxLength={140} value={note} onChangeText={setNote} />
          {!none ? <Facts testID="gchat-gift-facts" on="card" rows={[['Each share', formatMinor(each, currency)], ['Shares', String(n)], ['Open for', GIFT_UNTIL[until]!.words]]} /> : null}
          <Body muted>Nothing leaves your account until someone claims a share. What isn’t claimed in time stays with you.</Body>
          {canSign ? (
            <Button
              primary
              icon="faceid"
              label={busy ? 'Dropping…' : none ? 'Drop' : `Drop ${total} with ${biometricName}`}
              disabled={busy || none || over}
              hint={busy ? 'Dropping…' : 'Add an amount first.'}
              onPress={() => void drop()}
            />
          ) : (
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
          )}
        </View>
      )}
      {refusal ? <Body style={{ color: c.danger }}>{refusal}</Body> : null}
    </BottomSheet>
  )
}
