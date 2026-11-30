import type { Agent } from '@talyvor/bff-client'
import { useCallback, useState } from 'react'
import { Text, View } from 'react-native'

import { KIND_LABEL, useAccount } from '@/account'
import { AccountHeldNotice } from '@/components/account-held'
import { AgentFundingSheet, type FundingDirection } from '@/components/agent-funding'
import { AgentRow, HOME_MONEY } from '@/components/home'
import { Icon, type IconName } from '@/components/icon'
import { MoneyLabel } from '@/components/money-label'
import { Press } from '@/components/press'
import { Back, Body, Card, Eyebrow, Headline, LoadState, Note, Screen, useLoad } from '@/components/ui'
import { WalletButtons, WalletSheet, type WalletAction } from '@/components/wallet-actions'
import { walletSides, WalletSide } from '@/components/wallets'
import { keysAvailable, phoneKey } from '@/keys'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

/** Wallets (B59.33), from Home's total: each side of money the account's kind has, and what each account holds in it;
 * Top up, Withdraw and, for Hybrid, Convert. B61.85: then Your agents, each with Add money and Take back, as Pocket Live's
 * Balances draws them. B57.156 — the rest as Pocket Live's Balances too: Sandbox at the top, a row per currency, the round
 * actions under them, and the note that names the account's kind. B57.181 — each agent's two buttons side by side in
 * halves, as Pocket Live's Balances draws them, Take back with the arrow down. */
export default function WalletsScreen() {
  const { client } = useSession()
  const load = useCallback(async () => {
    const [accounts, key, book] = await Promise.all([client.moneyAccounts(), phoneKey(client).catch(() => null), client.book()])
    return { accounts: accounts.accounts ?? [], hasKey: !!key?.here && keysAvailable(), agents: (book.agents ?? []).filter((a) => !a.archived_at) }
  }, [client])
  const { data, error, loading, reload } = useLoad(load)
  const { account, shows, held } = useAccount(client)
  const [action, setAction] = useState<WalletAction | null>(null)
  const [funding, setFunding] = useState<{ agent: Agent; direction: FundingDirection } | null>(null)
  const [moved, setMoved] = useState('')

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <Back home="/money" />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Headline>Wallets</Headline>
        <MoneyLabel capability={HOME_MONEY} />
      </View>
      <AccountHeldNotice held={held} />
      <LoadState loading={(loading && !data) || !shows} error={error} />
      {data && shows ? (
        <>
          {walletSides(data.accounts, shows).map((s) => (
            <WalletSide key={s.side} {...s} />
          ))}
          <WalletButtons shows={shows} held={held} onPress={setAction} />
          {data.agents.length ? (
            <View style={{ gap: 12 }} testID="wallets-agents">
              <Eyebrow>{shows.agents}</Eyebrow>
              {moved ? <Body>{moved}</Body> : null}
              <Card white>
                {data.agents.map((g, i) => (
                  <View key={g.id}>
                    <AgentRow agent={g} accounts={data.accounts} shows={shows} waiting={false} first={i === 0} />
                    <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 14 }}>
                      <Half icon="plus" label="Add money" accessibilityLabel={`Add money to ${g.name}`} held={held} onPress={() => setFunding({ agent: g, direction: 'to_agent' })} />
                      <Half icon="arrowDown" label="Take back" accessibilityLabel={`Take back from ${g.name}`} held={held} onPress={() => setFunding({ agent: g, direction: 'to_company' })} />
                    </View>
                  </View>
                ))}
              </Card>
            </View>
          ) : null}
          <Note icon="lock">{`This is a ${KIND_LABEL[account?.money_kind ?? 'hybrid']} account. Another kind of money is another account, opened and checked on its own.`}</Note>
          {funding ? (
            <AgentFundingSheet
              agent={funding.agent}
              direction={funding.direction}
              onClose={() => setFunding(null)}
              onDone={(said) => {
                setMoved(said)
                reload()
              }}
            />
          ) : null}
          <WalletSheet action={action} client={client} shows={shows} accounts={data.accounts} hasKey={data.hasKey} onClose={() => setAction(null)} onDone={reload} />
        </>
      ) : null}
    </Screen>
  )
}

/** One of an agent's two buttons on Balances, in half the row: Pocket Live's .agmove .two .btn, 44 tall with its words at 15. */
function Half({ icon, label, accessibilityLabel, held, onPress }: { icon: IconName; label: string; accessibilityLabel: string; held?: string; onPress: () => void }) {
  const { c } = useTheme()
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: held !== undefined }}
      accessibilityHint={held}
      disabled={held !== undefined}
      onPress={onPress}
      style={({ pressed }) => [
        { flex: 1, height: 44, paddingHorizontal: 12, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: c.cloud2 },
        (pressed || held !== undefined) && { opacity: 0.6 },
      ]}>
      <Icon name={icon} color={c.ink} />
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink }}>{label}</Text>
    </Press>
  )
}
