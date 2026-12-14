import { router } from 'expo-router'
import { useCallback } from 'react'
import { Text, View } from 'react-native'

import { accountChip, useAccount } from '@/account'
import { COMPANY_ROW } from '@/company-words'
import { HELP_ROW } from '@/help-words'
import { PLAN_WORDS } from '@/plan-words'
import { AccountSettings } from '@/components/account-settings'
import { FindMeSettings } from '@/components/find-me'
import { LookAndSound } from '@/components/look-and-sound'
import { Icon, type IconName } from '@/components/icon'
import { NoticeSettingsCard } from '@/components/notice-settings'
import { OtherChats } from '@/components/other-chats'
import { SignOutEverywhere } from '@/components/sign-out-everywhere'
import { UnlockSettings } from '@/components/unlock-settings'
import { Limits, SecurityKeys, SharedWithYou, TeamAndRoles } from '@/components/settings-access'
import { Button, Card, Eyebrow, Headline, LoadState, Row, Screen, useLoad } from '@/components/ui'
import { useAreas } from '@/areas'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// B59.35 — Settings, from the button at the top right of Home (launch pack design, DECISIONS 3): whose account this is,
// when notices arrive, Activity and its exports, and signing out of this phone.
// B57.132 — drawn in Pocket: its own Back and headline, the account's avatar as the switcher draws it, rows in cloud cards.
// B59.11 — the account's chip under its name ("Business · Hybrid"), and its kind of money and type in the web's words.
// B59.29 — Help and complaints, Your data and Close this account, as the web's Settings lists them (suite B59.28).
// B59.32 — a Business's Company details, under its profile (suite B59.31).
// B57.138 — the kind of money as launch-pack P11's choices and the Account type card (components/account-settings.tsx).
// B61.39 — Help, first in its card, opens the Help chat (/help), as Pocket Live's Settings draws it.
// B59.39 — Security keys, Team and roles (a Business's alone: not drawn at all for Personal), and each agent's Limits.
// B61.60 — Plan, as the web's Settings lists it (suite B61.59): the plan Lens has the account on, by its name.
// B28.463 — a Personal account sees only the accounts shared with it through a role (launch pack 3.4; suite B28.70).
// B61.94 — under the profile, the person's Talyvor name and who can find them, to pay them (components/find-me.tsx).
// B61.127 — Look and sound, under Notifications as Pocket Live draws it: light or dark, and the Sounds switch.
// B57.225 — Sign out everywhere, the web's Connect your AI card (suite B52.9, B57.158), above signing out of this phone.
// B68.14 — You, the fourth tab (design/talyvor-chat CHAT-DESIGN.md section 1): Settings as it was, with no Back. The AI
// chat, no longer a tab, opens from Help's card for a workspace that has it (B59.3).
// B68.29 — Your devices, under Security keys: the phones the person chats on, adding one, and the chats' backup.
// B68.74 — Talyvor in other chats, under Limits, as the web's Settings draws it (suite B68.66): Claude through the
// connector, then Slack, Teams and Discord (components/other-chats.tsx).
// B68.34 — the chat card of CHAT-DESIGN.md section 8 under the profile: My code (Codes, B68.32) and Who can read what
// (settings/privacy.tsx). B68.59 — its third row, Link a computer, opens the scanner for the computer's code (screen 9).

type HelpRow = { to: '/help' | '/chat' | '/settings/help' | '/settings/data' | '/settings/close'; icon: IconName; title: string; line?: string }

const HELP_ROWS: readonly HelpRow[] = [
  { to: '/help', icon: 'chat', title: HELP_ROW.title, line: HELP_ROW.line },
  { to: '/settings/help', icon: 'send', title: 'Help and complaints', line: 'Ask us something, or make a complaint' },
  { to: '/settings/data', icon: 'download', title: 'Your data', line: 'A copy of your data, or ask for it to be deleted' },
  { to: '/settings/close', icon: 'trash', title: 'Close this account', line: 'What must be empty first, and asking to close' },
]

/** The AI chat's row, by its own screen's headline. */
const ASK_ROW: HelpRow = { to: '/chat', icon: 'chat', title: 'Ask Talyvor' }

export default function SettingsScreen() {
  const { client, signOut } = useSession()
  const { c } = useTheme()
  const load = useCallback(async () => {
    const [me, name, notices] = await Promise.all([client.me(), client.workspaceName(), client.notices()])
    return { id: me.workspace_id, name: name.name, settings: notices.settings }
  }, [client])
  const { data, error, loading, reload } = useLoad(load)
  const { account } = useAccount(client)
  const loadPlan = useCallback(() => client.plan().then((p) => p.name ?? null, () => null), [client])
  const plan = useLoad(loadPlan).data
  const areas = useAreas(client)
  // B69.35 — Traveller details (screen 20): nothing at all for a role Lens refuses.
  const loadTravellers = useCallback(() => client.travellers().then((t) => t.length, () => null), [client])
  const travellers = useLoad(loadTravellers).data
  const helpRows = areas?.has('chat') ? [HELP_ROWS[0], ASK_ROW, ...HELP_ROWS.slice(1)] : HELP_ROWS
  const tile = { width: 36, height: 36, borderRadius: 18, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: c.cloud2 }

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <Headline>You</Headline>
      <LoadState loading={loading && !data} error={error} />
      {data ? (
        <>
          <Eyebrow>Profile</Eyebrow>
          <Card>
            <Row
              first
              left={
                <View style={tile}>
                  <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink }}>{(data.name || data.id).slice(0, 1).toUpperCase()}</Text>
                </View>
              }
              title={data.name || data.id}
              sub={account ? accountChip(account) : 'Account'}
            />
            <Row title={data.id} sub="Account ID" />
            <Row
              left={
                <View style={tile}>
                  <Icon name="billing" size={18} color={c.ink} />
                </View>
              }
              title={PLAN_WORDS.title}
              sub={plan ?? undefined}
              right={<Icon name="chev" size={16} color={c.ink3} />}
              onPress={() => router.push('/settings/plan')}
            />
            {account?.account_type === 'business' ? (
              <Row
                left={
                  <View style={tile}>
                    <Icon name="shield" size={18} color={c.ink} />
                  </View>
                }
                title={COMPANY_ROW.title}
                sub={COMPANY_ROW.line}
                right={<Icon name="chev" size={16} color={c.ink3} />}
                onPress={() => router.push('/settings/company')}
              />
            ) : null}
          </Card>
          <Card testID="you-chat-card">
            <Row
              first
              left={
                <View style={tile}>
                  <Icon name="scan" size={18} color={c.ink} />
                </View>
              }
              title="My code"
              sub="People scan it to add you or pay you"
              right={<Icon name="chev" size={16} color={c.ink3} />}
              onPress={() => router.push('/code')}
            />
            <Row
              left={
                <View style={tile}>
                  <Icon name="eye" size={18} color={c.ink} />
                </View>
              }
              title="Who can read what"
              sub="Chats, calls, payments, agents"
              right={<Icon name="chev" size={16} color={c.ink3} />}
              onPress={() => router.push('/settings/privacy')}
            />
            <Row
              left={
                <View style={tile}>
                  <Icon name="link" size={18} color={c.ink} />
                </View>
              }
              title="Link a computer"
              sub="Scan the code on its screen"
              right={<Icon name="chev" size={16} color={c.ink3} />}
              onPress={() => router.push('/code?tab=scan')}
            />
            {travellers != null ? (
              <Row
                left={
                  <View style={tile}>
                    <Icon name="lock" size={18} color={c.ink} />
                  </View>
                }
                title="Traveller details"
                sub={`Passports, kept locked · ${travellers} traveller${travellers === 1 ? '' : 's'}`}
                right={<Icon name="chev" size={16} color={c.ink3} />}
                onPress={() => router.push('/settings/travellers')}
              />
            ) : null}
          </Card>
          <FindMeSettings />

          {account ? <AccountSettings account={account} /> : null}

          {/* B61.27 — Face ID on or off for opening the app. */}
          <UnlockSettings />
          <SecurityKeys />
          {/* B68.29 — the phones the person chats on, adding one, and the backup of their chats. */}
          <Card>
            <Row
              first
              left={
                <View style={tile}>
                  <Icon name="phone" size={18} color={c.ink} />
                </View>
              }
              title="Your devices"
              sub="The phones you chat on, and your backup"
              right={<Icon name="chev" size={16} color={c.ink3} />}
              onPress={() => router.push('/settings/devices')}
            />
          </Card>
          {account?.account_type === 'business' ? (
            <TeamAndRoles />
          ) : account ? (
            <>
              <Eyebrow>Accounts shared with you</Eyebrow>
              <SharedWithYou />
            </>
          ) : null}
          <Limits />
          <OtherChats />

          <Eyebrow>Notifications</Eyebrow>
          <NoticeSettingsCard initial={data.settings} />
          <LookAndSound />

          <Eyebrow>Activity</Eyebrow>
          <Card>
            <Row
              first
              left={
                <View style={tile}>
                  <Icon name="statements" size={18} color={c.ink} />
                </View>
              }
              title="Activity"
              right={<Icon name="chev" size={16} color={c.ink3} />}
              onPress={() => router.push('/activity')}
            />
          </Card>

          <Eyebrow>Help and your account</Eyebrow>
          <Card>
            {helpRows.map((r, i) => (
              <Row
                key={r.to}
                first={i === 0}
                left={
                  <View style={tile}>
                    <Icon name={r.icon} size={18} color={c.ink} />
                  </View>
                }
                title={r.title}
                sub={r.line}
                right={<Icon name="chev" size={16} color={c.ink3} />}
                onPress={() => router.push(r.to)}
              />
            ))}
          </Card>

          <SignOutEverywhere />
          <Button variant="secondary" label="Sign out" onPress={() => void signOut()} />
        </>
      ) : null}
    </Screen>
  )
}
