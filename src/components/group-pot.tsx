import { amountMinor, type CurrencyAccount, formatMinor } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { useAccount } from '../account'
import { type GroupPot, potHeld, splitCost, whyNotAdd, whyNotPay } from '../group-pot'
import { biometricName } from '../keys'
import { useSession } from '../session'
import { fonts, useTheme } from '../theme'
import { AmountPad, shownAmount } from './amount-pad'
import { Choice, CURRENCY_NAME } from './chat-money'
import { PickCard, PickRow } from './chat-list'
import { HOME_MONEY } from './home'
import { Icon } from './icon'
import { MoneyLabel } from './money-label'
import { BottomSheet } from './pay-sheet'
import { initials } from './person-thread'
import { Press } from './press'
import { Body, Button, Field } from './ui'

// B68.44 — a group's pot on the phone (CHAT-DESIGN.md section 8, screen 6; texts-light.json "ph gchat", "ph sheet:potMoney"
// and "ph sheet:potAdd"): under the header the pot, what it holds (26 display), a bar toward its goal, Add, and Lens's line
// for the split agreed up front. The money button opens "The pot": Add to the pot (Face ID, as pay-a-person), Pay from
// the pot (greyed with Lens's reason for a member the owner has not let spend), Split a cost (a message: nothing moves).

/** The pot under the header. */
export function PotCard({ g, onAdd }: { g: GroupPot; onAdd: () => void }) {
  const { c } = useTheme()
  const { pot } = g.view
  const held = potHeld(g.view)
  const amount = formatMinor(held, pot.currency)
  const no = whyNotAdd(g)
  const filled = pot.goal_minor > 0 ? Math.min(1, held / pot.goal_minor) : 0
  return (
    <View testID="gchat-pot" style={{ borderRadius: 22, padding: 16, gap: 10, backgroundColor: c.page, boxShadow: `0 0 0 1px ${c.line}, 0 16px 32px -24px rgba(17,18,22,0.5)` }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <View style={{ flexShrink: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="wallet" size={16} color={c.ink2} />
            <Text style={{ fontFamily: fonts.uiBold, fontSize: 12, letterSpacing: 0.48, color: c.ink2 }}>THE POT</Text>
          </View>
          <Text testID="gchat-pot-amount" accessibilityLabel={`The pot holds ${amount}`} style={{ fontFamily: fonts.display, fontSize: 26, letterSpacing: -0.78, color: c.ink, fontVariant: ['tabular-nums'] }}>
            {amount}
          </Text>
        </View>
        <Press
          kind="round"
          accessibilityRole="button"
          accessibilityLabel="Add"
          accessibilityHint={no || 'Add to the pot'}
          accessibilityState={no ? { disabled: true } : undefined}
          disabled={!!no}
          onPress={onAdd}
          radius={24}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 48, paddingHorizontal: 20, borderRadius: 24, backgroundColor: c.ink, opacity: no ? 0.5 : 1 }}>
          <Icon name="plus" size={16} color={c.page} />
          <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.page }}>Add</Text>
        </Press>
      </View>
      {pot.goal_minor > 0 ? (
        <View
          testID="gchat-pot-bar"
          accessibilityRole="progressbar"
          accessibilityLabel={`${amount} of the ${formatMinor(pot.goal_minor, pot.currency)} goal`}
          accessibilityValue={{ min: 0, max: 100, now: Math.round(filled * 100) }}
          style={{ height: 8, borderRadius: 4, backgroundColor: c.cloud2, overflow: 'hidden' }}>
          <View style={{ width: `${filled * 100}%`, height: '100%', borderRadius: 4, backgroundColor: c.ink }} />
        </View>
      ) : null}
      <Text testID="gchat-pot-split" style={{ fontFamily: fonts.ui, fontSize: 14, lineHeight: 20, color: c.ink2 }}>
        {no || pot.split_line}
      </Text>
    </View>
  )
}

/** One move of the pot, drawn from Lens's record as the membership lines draw theirs. */
export function PotLine({ words }: { words: string }) {
  const { c } = useTheme()
  return (
    <View testID="gchat-pot-line" style={{ alignSelf: 'center', maxWidth: 320, marginVertical: 2, flexDirection: 'row', gap: 6, alignItems: 'center', borderRadius: 14, paddingVertical: 5, paddingHorizontal: 11, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
      <Icon name="wallet" size={14} color={c.ink} />
      <Text style={{ flexShrink: 1, fontFamily: fonts.uiMedium, fontSize: 12, lineHeight: 16, color: c.ink }}>{words}</Text>
    </View>
  )
}

export type PotStep = 'choose' | 'add' | 'pay' | 'split' | null

/** A person of the group the pot may pay. */
export type PotPayee = { id: string; name: string }

/** "The pot" and its three choices. Each answers a refusal in words, or nothing. */
export function PotSheet({
  step,
  onStep,
  g,
  title,
  account,
  canSign,
  payees,
  onAdd,
  onPay,
  onSplit,
}: {
  step: PotStep
  onStep: (s: PotStep) => void
  g: GroupPot
  /** the group's name */
  title: string
  /** the account an add leaves: an open one of mine in the pot's currency */
  account: CurrencyAccount | undefined
  canSign: boolean
  payees: readonly PotPayee[]
  onAdd: (minor: number) => Promise<string | void>
  onPay: (to: PotPayee, minor: number) => Promise<string | void>
  onSplit: (minor: number, what: string) => Promise<string | void>
}) {
  const { c } = useTheme()
  const { client } = useSession()
  // The account held is said on Add, as pay-a-person says it.
  const { held } = useAccount(client)
  const { pot } = g.view
  const currency = pot.currency
  const [typed, setTyped] = useState('')
  const [what, setWhat] = useState('')
  const [to, setTo] = useState<PotPayee | null>(null)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState('')
  const [openedOn, setOpenedOn] = useState<PotStep>(null)
  if (openedOn !== step) {
    setOpenedOn(step)
    setTyped('')
    setWhat('')
    setTo(null)
    setRefusal('')
  }
  const minor = amountMinor(typed, currency)
  const total = minor !== null ? formatMinor(minor, currency) : ''
  const none = minor === null || minor <= 0
  const balance = `${CURRENCY_NAME[currency] ?? currency} balance`
  const noPay = whyNotPay(g.room)
  const noAdd = whyNotAdd(g)
  const over = step === 'add' && account && minor !== null && minor > account.live_minor
  const places = currency === 'USDC' ? 6 : 2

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

  const heading = { choose: 'The pot', add: 'Add to the pot', pay: 'Pay from the pot', split: 'Split a cost' }[step ?? 'choose']
  const amount = (
    <>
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
    </>
  )
  const parts = step === 'split' && minor !== null ? splitCost(minor, g) : []

  return (
    <BottomSheet visible={step !== null} onClose={() => !busy && onStep(null)} testID="gchat-pot-sheet" edge={false}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={{ flexShrink: 1, fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
          {heading}
        </Text>
        <MoneyLabel capability={HOME_MONEY} />
      </View>
      {step === 'choose' ? (
        <View style={{ gap: 10 }}>
          <Body muted>{`${title} holds ${formatMinor(potHeld(g.view), currency)}. Everyone here sees every move.`}</Body>
          <View testID="gchat-pot-choices" style={{ borderRadius: 18, paddingHorizontal: 16, paddingVertical: 2, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
            <Choice first icon="plus" strong words="Add to the pot" sub={noAdd || `From your ${balance}`} disabled={!!noAdd} onPress={() => onStep('add')} />
            <Choice icon="send" words="Pay from the pot" sub={noPay || 'The people the group named say yes'} disabled={!!noPay} onPress={() => onStep('pay')} />
            <Choice icon="swap" words="Split a cost" sub="By the shares agreed up front" onPress={() => onStep('split')} />
          </View>
        </View>
      ) : step === 'add' ? (
        !account ? (
          <Body muted>{`You have no open account in ${CURRENCY_NAME[currency] ?? currency} to add from.`}</Body>
        ) : (
          <View style={{ gap: 10 }}>
            <Body muted>{`From your ${balance}. It holds ${formatMinor(account.live_minor, currency)}.`}</Body>
            <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'center' }}>
              {[50, 100, 200].map((q) => {
                const picked = minor === q * 10 ** places
                return <Button key={q} small variant={picked ? 'primary' : 'secondary'} label={formatMinor(q * 10 ** places, currency).replace(/\.0+$/, '')} onPress={() => setTyped(String(q))} />
              })}
            </View>
            {amount}
            {canSign ? (
              <Button
                primary
                icon="faceid"
                label={busy ? 'Adding…' : none ? 'Add' : `Add ${total} with ${biometricName}`}
                disabled={busy || none || !!over || held !== undefined}
                hint={busy ? 'Adding…' : (held ?? 'Add an amount first.')}
                onPress={() => void go(() => onAdd(minor!))}
              />
            ) : (
              <>
                <Body muted>{`Turn on Approve with ${biometricName} on this phone first: Talyvor asks for ${biometricName} before each payment from this phone.`}</Body>
                <Button
                  primary
                  label="Approvals on this phone"
                  onPress={() => {
                    onStep(null)
                    router.push('/approvals')
                  }}
                />
              </>
            )}
            <Body muted>{pot.split_line}</Body>
          </View>
        )
      ) : step === 'pay' ? (
        !to ? (
          <View style={{ gap: 10 }}>
            <Body muted>Who gets it?</Body>
            {payees.length ? (
              <PickCard testID="gchat-pot-payees">
                {payees.map((p, i) => (
                  <PickRow
                    key={p.id}
                    first={i === 0}
                    picture={<Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink2 }}>{initials(p.name)}</Text>}
                    title={p.name}
                    label={`Pay ${p.name}`}
                    right={<Icon name="chev" size={16} color={c.ink3} />}
                    onPress={() => setTo(p)}
                  />
                ))}
              </PickCard>
            ) : (
              <Body muted>There is nobody else in this group to pay.</Body>
            )}
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            <Body muted>{`To ${to.name}, from the pot. It holds ${formatMinor(potHeld(g.view), currency)}.`}</Body>
            {amount}
            <Button
              primary
              label={busy ? 'Paying…' : none ? 'Pay' : `Pay ${total} to ${to.name}`}
              disabled={busy || none}
              hint={busy ? 'Paying…' : 'Add an amount first.'}
              onPress={() => void go(() => onPay(to, minor!))}
            />
          </View>
        )
      ) : step === 'split' ? (
        <View style={{ gap: 10 }}>
          <Body muted>{`${pot.split_line}. The group sees the split. No money moves.`}</Body>
          {amount}
          {parts.length ? (
            <View testID="gchat-pot-parts" style={{ gap: 4 }}>
              {parts.map((p) => (
                <View key={p.who} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Body>{p.who}</Body>
                  <Body style={{ fontFamily: fonts.uiBold, fontVariant: ['tabular-nums'] }}>{formatMinor(p.minor, currency)}</Body>
                </View>
              ))}
            </View>
          ) : null}
          <Field label="What for" placeholder="The flat" maxLength={80} value={what} onChangeText={setWhat} />
          <Button primary label={busy ? 'Sending…' : 'Share the split'} disabled={busy || none || !parts.length} hint={busy ? 'Sending…' : 'Add an amount first.'} onPress={() => void go(() => onSplit(minor!, what.trim()))} />
        </View>
      ) : null}
      {refusal ? <Body style={{ color: c.danger }}>{refusal}</Body> : null}
    </BottomSheet>
  )
}
