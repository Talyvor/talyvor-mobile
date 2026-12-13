import { type MoneyStatementLine, type SpendPayment } from '@talyvor/bff-client'
import { router, useLocalSearchParams } from 'expo-router'
import { useCallback } from 'react'
import { Text, View } from 'react-native'

import { PersonPaymentReceipt } from '@/components/chat-money'
import { HOME_MONEY } from '@/components/home'
import { Icon } from '@/components/icon'
import { MoneyLabel } from '@/components/money-label'
import { PaymentReceipt } from '@/components/payment-proof'
import { Press } from '@/components/press'
import { whoseOf } from '@/components/spending'
import { Back, Body, Headline, LoadState, Screen, useLoad } from '@/components/ui'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

const DAY = 24 * 60 * 60 * 1000

/** B62.4 — a payment's screen, opened from Spending's payments: the payment, the agent's task and its proof (Lens B62.1),
 * the web's B62.3 in the phone's layout. `at` is when it was made, so its month's payments are the ones read.
 * B57.191 — drawn as the P10 receipt, under Payment as Instant transfer's draws its Receipt. */
export default function PaymentScreen() {
  const { entry, at, account } = useLocalSearchParams<{ entry: string; at?: string; account?: string }>()
  // B68.31 — a payment to or from a person, opened from its card in a chat: its line on the account's own statement.
  return account ? <PersonPaymentScreen entry={entry} at={at} account={account} /> : <SpendPaymentScreen entry={entry} at={at} />
}

function SpendPaymentScreen({ entry, at }: { entry: string; at?: string }) {
  const { client } = useSession()
  const load = useCallback(async (): Promise<{ payment: SpendPayment | null; agents: { id: string; name: string }[] }> => {
    const t = at ? new Date(at).getTime() : Date.now()
    const [spending, book] = await Promise.all([client.spending(new Date(t - DAY).toISOString(), new Date(t + DAY).toISOString()), client.book()])
    return { payment: (spending.payments ?? []).find((p) => p.entry_id === entry) ?? null, agents: book.agents ?? [] }
  }, [client, entry, at])
  const { data, error, loading, reload } = useLoad(load)
  const p = data?.payment

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <Back home="/spending" to="Spending" />
      <Headline>Payment</Headline>
      <LoadState loading={loading && !data} error={error} />
      {data && !p ? <Body muted>There is no payment at this address. It may belong to another workspace.</Body> : null}
      {data && p ? <PaymentReceipt payment={p} whose={whoseOf(data.agents)(p.agent_id)} /> : null}
    </Screen>
  )
}

const ymd = (t: number) => new Date(t).toISOString().slice(0, 10)

function PersonPaymentScreen({ entry, at, account }: { entry: string; at?: string; account: string }) {
  const { client } = useSession()
  const load = useCallback(async (): Promise<{ line: MoneyStatementLine | null; currency: string }> => {
    const t = at ? new Date(at).getTime() : Date.now()
    const st = await client.accountStatement(account, ymd(t - DAY), ymd(t + 2 * DAY))
    return { line: (st.lines ?? []).find((l) => l.entry_id === entry && l.kind === 'person_payment') ?? null, currency: st.currency }
  }, [client, entry, at, account])
  const { data, error, loading, reload } = useLoad(load)
  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <PaymentBar />
      <LoadState loading={loading && !data} error={error} />
      {data && !data.line ? <Body muted>There is no payment at this address. It may belong to another workspace.</Body> : null}
      {data?.line ? <PersonPaymentReceipt line={data.line} currency={data.currency} /> : null}
    </Screen>
  )
}

/** B57.264 — a person payment's bar, as the reference's Payment draws it (navBack): back, Payment in the middle, Sandbox. */
function PaymentBar() {
  const { c } = useTheme()
  return (
    <View testID="payment-bar" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56 }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 56, right: 56, alignItems: 'center' }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ fontFamily: fonts.display, fontSize: 19, letterSpacing: -0.4, color: c.ink }}>
          Payment
        </Text>
      </View>
      <Press kind="round" accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} onPress={() => (router.canGoBack() ? router.back() : router.replace('/chats'))} style={{ width: 36, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="back" size={22} color={c.ink} />
      </Press>
      <View style={{ justifyContent: 'center' }}>
        <MoneyLabel capability={HOME_MONEY} />
      </View>
    </View>
  )
}
