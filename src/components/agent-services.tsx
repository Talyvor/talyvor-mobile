import { type Agent, type AgentService, BffError, formatMinor, type ServiceGrant, type ServiceProvider, type ServiceSuggestion } from '@talyvor/bff-client'
import { router } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'

import { ABILITIES, changeService, initials, KIND_WORDS, LIMIT_FIRST, LIMITS, serviceChip, serviceCurrency, serviceRefusal, serviceSub, widens } from '../agent-services'
import { clockAt } from '../plan-services'
import { biometricName, phoneKey } from '../keys'
import { useSession } from '../session'
import { play } from '../sound'
import { agentColours, alpha, fonts, over, useTheme } from '../theme'
import { Icon, type IconName } from './icon'
import { BottomSheet } from './pay-sheet'
import { Press } from './press'
import { OnSolid, RowCard, SheetRow, SheetTitle, SwitchRow } from './thread-services'
import { Body, Button, Chip } from './ui'

// agent-services.tsx — B69.31: connect a service and "Its services" on the phone (talyvor-chat CHAT-DESIGN.md section 10,
// screen 14; Lens B69.1), as the web's B69.28. A service the agent showed its owner is a solid card in its chat, drawn from
// Lens's list and the connection as it is now, never from the agent's words. The connect sheet has the approval sheet's
// tangerine edge, since it is a yes; "Connect with Face ID" signs with this phone's key over Lens's challenge for exactly
// that grant (changeService). In the manage sheet more is signed and less applies at once. Nothing here moves money.
// B57.274 draws them in Pocket, as chat4.js and chat4.css draw screen 14: the service's tile in an agent colour, the
// sheets' rows in one card, the manage and "Not yet" sheets' heads, the chips and the solid card's measures.

type Who = Pick<Agent, 'id' | 'name' | 'wallet_kind' | 'fiat_currency'>

/** The colours a live service's tile takes, in the reference's order (chat4.js SERVICES). */
const SERVICE_HUES = [agentColours.cobalt, agentColours.orchid, agentColours.rose, agentColours.mint, agentColours.sky, agentColours.lime]

/** A service's colour: one of the agent colours, the same for it every time; grey while it is "Not yet". */
function serviceHue(p: Pick<ServiceProvider, 'id' | 'status'>, grey: string): string {
  if (p.status !== 'live') return grey
  let h = 0
  for (const ch of p.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return SERVICE_HUES[h % SERVICE_HUES.length]!
}

/** A service's line: its kind and door, or its kind alone while it has no door ("Not yet"). */
const lineOf = (p: ServiceProvider) => (p.status === 'live' ? serviceSub(p) : (KIND_WORDS[p.kind] ?? ''))

/** A service's tile: its initials on its colour at 18% with a ring of it (chat4.css .av.svct). */
export function ServiceTile({ p }: { p: Pick<ServiceProvider, 'id' | 'name' | 'status'> }) {
  const { c } = useTheme()
  const hue = serviceHue(p, c.ink3)
  return (
    <View testID="svc-tile" accessible={false} style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: over(hue, 0.18, c.page), boxShadow: `inset 0 0 0 1.5px ${alpha(hue, 0.55)}` }}>
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 13, letterSpacing: 0.13, color: c.ink }}>{initials(p.name)}</Text>
    </View>
  )
}

/** The tile, a bold line and the line under it, under a sheet's title: the service's name when connecting, what the agent
 * holds there when managing, "Not yet" when it has no door. */
function SheetHead({ p, bold, line }: { p: ServiceProvider; bold: string; line: string }) {
  const { c } = useTheme()
  return (
    <View testID="svc-head" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <ServiceTile p={p} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: fonts.uiBold, fontSize: 17, color: c.ink }}>{bold}</Text>
        {line ? <Text style={{ fontFamily: fonts.ui, fontSize: 13.5, color: c.ink2 }}>{line}</Text> : null}
      </View>
    </View>
  )
}

/** A section's title in a sheet (.sec-h h3). */
export function SubHead({ children }: { children: string }) {
  const { c } = useTheme()
  return (
    <Text accessibilityRole="header" style={{ marginTop: 6, fontFamily: fonts.display, fontSize: 19, letterSpacing: -0.38, color: c.ink }}>
      {children}
    </Text>
  )
}

const ABILITY_ICON: Record<string, IconName> = { search: 'search', book: 'check' }

/** "<name> can": Search, always on, and Book as a switch where the service offers it. */
function Abilities({ agentName, p, book, disabled, onBook }: { agentName: string; p: ServiceProvider; book: boolean; disabled: boolean; onBook: (on: boolean) => void }) {
  const shown = ABILITIES.filter((a) => a.key === 'search' || p.abilities.includes(a.key))
  return (
    <>
      <SubHead>{`${agentName} can`}</SubHead>
      <RowCard testID="svc-abilities">
        {shown.map((a, i) =>
          a.key === 'search' ? (
            <SheetRow key={a.key} first={i === 0} icon={ABILITY_ICON[a.key]} title={a.title} line={a.sub} end={<Chip>Always</Chip>} />
          ) : (
            <SwitchRow key={a.key} first={i === 0} icon={ABILITY_ICON[a.key]} label={a.title} sub={a.sub} value={book} disabled={disabled} onValueChange={onBook} />
          ),
        )}
      </RowCard>
    </>
  )
}

/** "The most for one booking": three amounts in the agent's currency, and the one it holds when that is another. */
function LimitPick({ currency, value, held, disabled, onPick }: { currency: string; value: number; held?: number; disabled: boolean; onPick: (n: number) => void }) {
  const { c } = useTheme()
  const amounts = [...new Set([...LIMITS, ...(held ? [held] : [])])].sort((a, b) => a - b)
  return (
    <>
      <SubHead>The most for one booking</SubHead>
      <View testID="svc-limit" accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 6, padding: 4, borderRadius: 26, backgroundColor: alpha(c.ink, 0.07) }}>
        {amounts.map((n) => {
          const on = value === n
          return (
            <Press
              key={n}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled }}
              disabled={disabled}
              onPress={() => onPick(n)}
              radius={22}
              style={{ flex: 1, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? c.ink : 'transparent', opacity: disabled ? 0.45 : 1 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.uiBold, fontSize: 14.5, color: on ? c.page : c.ink, fontVariant: ['tabular-nums'] }}>{formatMinor(n, currency)}</Text>
            </Press>
          )
        })}
      </View>
    </>
  )
}

function GetsNeverGets({ p, agentName }: { p: ServiceProvider; agentName: string }) {
  return (
    <>
      <SubHead>{`${p.name} gets`}</SubHead>
      <RowCard>
        <SheetRow first icon="user" title="Your name and traveller details" line={`Only when ${agentName} books, sent straight from Talyvor`} />
      </RowCard>
      <SubHead>{`${p.name} never gets`}</SubHead>
      <RowCard>
        <SheetRow first icon="x" title={`Your balance, your other agents or your ${biometricName === 'Face ID' ? 'Face ID' : 'fingerprint'}`} line="And nothing from your chats" />
      </RowCard>
    </>
  )
}

/** Whether this phone signs for this workspace; undefined while it is read. */
function usePhoneSigns(): boolean | undefined {
  const { client } = useSession()
  const [signs, setSigns] = useState<boolean>()
  useEffect(() => {
    let live = true
    phoneKey(client).then(
      (k) => live && setSigns(!!k?.here),
      () => live && setSigns(false),
    )
    return () => {
      live = false
    }
  }, [client])
  return signs
}

/**
 * Connects, widens, narrows or disconnects one service of an agent, once per press: a second tap while one is on its way
 * sends nothing.
 */
function useServiceChange(agent: Who, p: ServiceProvider, current: AgentService | null, onChanged: () => void) {
  const { client } = useSession()
  const sent = useRef(false)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState('')
  const [done, setDone] = useState(false)
  const once = useCallback(
    async (run: () => Promise<unknown>, sound: boolean) => {
      if (sent.current) return
      sent.current = true
      setBusy(true)
      setRefusal('')
      try {
        await run()
        if (sound) play('approved')
        setDone(true)
        onChanged()
      } catch (err) {
        if (err instanceof BffError) play('refused')
        setRefusal(serviceRefusal(err))
      } finally {
        sent.current = false
        setBusy(false)
      }
    },
    [onChanged],
  )
  return {
    busy,
    refusal,
    done,
    apply: (g: ServiceGrant) => once(() => changeService(client, agent, p, current, g), widens(current, g)),
    disconnect: () => once(() => client.disconnectService(agent.id, p.id), false),
  }
}

/**
 * The connect sheet (svcConnect) for a service the agent does not hold, and the same switch and limit with Disconnect
 * (svcManage) for one it holds. Connecting sends once, signed; in the manage sheet more is signed at once and less
 * applies at once.
 */
export function ServiceSheet({ agent, p, current, onClose, onChanged }: { agent: Who; p: ServiceProvider; current: AgentService | null; onClose: () => void; onChanged: () => void }) {
  const { c } = useTheme()
  const signs = usePhoneSigns()
  const currency = current?.currency ?? serviceCurrency(agent)
  const offersBook = p.abilities.includes('book')
  const [limit, setLimit] = useState(current?.limit_minor ?? LIMIT_FIRST)
  const [book, setBook] = useState(current ? current.abilities.includes('book') : offersBook)
  // Connected or disconnected, the sheet closes: the chat says so, and the card's row shows its chip.
  const done = useCallback(() => {
    onChanged()
    if (!current) onClose()
  }, [current, onChanged, onClose])
  const ch = useServiceChange(agent, p, current, done)
  const grantOf = (n: number, b: boolean): ServiceGrant => ({ abilities: b && offersBook ? ['search', 'book'] : ['search'], limit_minor: n, currency })
  const failed = ch.refusal ? <Body style={{ color: c.critical }}>{ch.refusal}</Body> : null
  const keyOff =
    signs === false ? (
      <>
        <Body muted>{`Turn on Approve with ${biometricName} on this phone first.`}</Body>
        <Button
          primary
          label="Approvals on this phone"
          onPress={() => {
            onClose()
            router.push('/approvals')
          }}
        />
      </>
    ) : null

  if (current) {
    // A wider change with no key here is never sent: the switch and the amount stay as they are, and the line says why.
    const apply = (g: ServiceGrant) => {
      if (widens(current, g) && !signs) return
      void ch.apply(g)
    }
    return (
      <BottomSheet visible edge={false} onClose={onClose} testID="svc-manage">
        <View style={{ gap: 12 }}>
          <SheetTitle>{p.name}</SheetTitle>
          <SheetHead p={p} bold={serviceChip(p, current)} line={serviceSub(p)} />
          <Abilities
            agentName={agent.name}
            p={p}
            book={current.abilities.includes('book')}
            disabled={ch.busy || (!signs && !current.abilities.includes('book'))}
            onBook={(on) => apply(grantOf(current.limit_minor, on))}
          />
          <LimitPick currency={current.currency} value={current.limit_minor} held={current.limit_minor} disabled={ch.busy} onPick={(n) => n !== current.limit_minor && apply(grantOf(n, current.abilities.includes('book')))} />
          <Body muted style={{ fontSize: 13.5, paddingHorizontal: 4 }}>{`More for ${agent.name} needs ${biometricName}. Less takes effect at once.`}</Body>
          {keyOff}
          {failed}
          <Button variant="secondary" icon="x" label="Disconnect" disabled={ch.busy} testID="svc-disconnect" onPress={() => void ch.disconnect()} />
          <Button variant="secondary" label="Done" onPress={onClose} />
        </View>
      </BottomSheet>
    )
  }

  return (
    <BottomSheet visible onClose={onClose} testID="svc-connect">
      <View style={{ gap: 12 }}>
        <SheetTitle>{`Connect ${p.name}?`}</SheetTitle>
        <SheetHead p={p} bold={p.name} line={serviceSub(p)} />
        <Abilities agentName={agent.name} p={p} book={book} disabled={ch.busy} onBook={setBook} />
        <LimitPick currency={currency} value={limit} disabled={ch.busy} onPick={setLimit} />
        <GetsNeverGets p={p} agentName={agent.name} />
        {failed}
        {keyOff}
        {signs ? (
          <Button
            primary
            icon={biometricName === 'Face ID' ? 'faceid' : 'key'}
            label={`Connect with ${biometricName}`}
            disabled={ch.busy || ch.done}
            hint="Connecting…"
            testID="svc-connect-yes"
            onPress={() => void ch.apply(grantOf(limit, book))}
          />
        ) : null}
        <Button variant="secondary" label="Not now" onPress={onClose} />
      </View>
    </BottomSheet>
  )
}

/** "Not yet" (svcSoon): why, and "Tell me when". */
export function ServiceSoon({ agentName, p, onClose }: { agentName: string; p: ServiceProvider; onClose: () => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const [told, setTold] = useState(p.tell_me_when)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState('')
  const tell = async () => {
    setBusy(true)
    setRefusal('')
    try {
      await client.tellMeWhen(p.id)
      setTold(true)
    } catch (err) {
      setRefusal(serviceRefusal(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <BottomSheet visible edge={false} onClose={onClose} testID="svc-soon">
      <View style={{ gap: 12 }}>
        <SheetTitle>{p.name}</SheetTitle>
        <SheetHead p={p} bold="Not yet" line={lineOf(p)} />
        <Body muted>{`${p.name} has no door for agents yet. Talyvor only uses a service’s official door, so ${agentName} can’t search or book there.`}</Body>
        {refusal ? <Body style={{ color: c.critical }}>{refusal}</Body> : null}
        <Button variant={told ? 'secondary' : 'primary'} icon={told ? 'check' : 'bell'} label={told ? 'We tell you when it opens' : 'Tell me when'} disabled={told || busy} testID="svc-tell" onPress={() => void tell()} />
        <Button variant="secondary" label="Close" onPress={onClose} />
      </View>
    </BottomSheet>
  )
}

/** Opens the right sheet for one service: connect, manage or not yet. */
function ServiceSheets({ agent, p, current, onClose, onChanged }: { agent: Who; p: ServiceProvider; current: AgentService | null; onClose: () => void; onChanged: () => void }) {
  if (p.status !== 'live') return <ServiceSoon agentName={agent.name} p={p} onClose={onClose} />
  return <ServiceSheet agent={agent} p={p} current={current} onClose={onClose} onChanged={onChanged} />
}

/**
 * A service the agent showed its owner, in its chat: the solid card "Service · Not connected" with "See what it asks"
 * while it is not connected, and the centred line "You connected <service> · <what it holds> · 09:44" once it is. Both
 * are drawn from Lens's list and the connection as it is now.
 */
export function ServiceCard({ s, agent, onChanged }: { s: ServiceSuggestion; agent: Who; onChanged: () => void }) {
  const { c } = useTheme()
  const [open, setOpen] = useState(false)
  const p = s.service
  if (s.connection) {
    return (
      <View testID="thread-service-connected" style={{ alignSelf: 'center', maxWidth: 320, flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 2, borderRadius: 14, paddingVertical: 5, paddingHorizontal: 11, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
        <Icon name="link" size={14} color={c.ink} />
        <Text style={{ flexShrink: 1, fontFamily: fonts.uiMedium, fontSize: 12, lineHeight: 16, color: c.ink }}>{`You connected ${p.name} · ${serviceChip(p, s.connection)} · ${clockAt(s.connection.connected_at)}`}</Text>
      </View>
    )
  }
  return (
    <OnSolid>
      <View testID="thread-service" accessibilityLabel="A service to connect" style={{ alignSelf: 'flex-start', width: 318, maxWidth: '100%', borderRadius: 22, paddingTop: 12, paddingHorizontal: 14, paddingBottom: 14, gap: 10, backgroundColor: c.page, boxShadow: `0 0 0 1px ${c.line}, 0 16px 32px -24px rgba(17,18,22,0.5)` }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="link" size={14} color={c.ink2} />
            <Text style={{ fontFamily: fonts.uiBold, fontSize: 12, letterSpacing: 0.48, textTransform: 'uppercase', color: c.ink2 }}>Service</Text>
          </View>
          <Chip dot>{p.status === 'live' ? 'Not connected' : 'Not yet'}</Chip>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <ServiceTile p={p} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>{p.name}</Text>
            <Text style={{ fontFamily: fonts.ui, fontSize: 13.5, color: c.ink2 }}>{serviceSub(p)}</Text>
          </View>
        </View>
        <Button primary label="See what it asks" testID="thread-service-open" onPress={() => setOpen(true)} />
        {open ? <ServiceSheets agent={agent} p={p} current={null} onClose={() => setOpen(false)} onChanged={onChanged} /> : null}
      </View>
    </OnSolid>
  )
}

/** "Its services" on the agent card, before "What it can and can't do": a row per service on Lens's list with its chip. */
export function ItsServices({ agent }: { agent: Who }) {
  const { client } = useSession()
  const { c } = useTheme()
  const [list, setList] = useState<{ services: ServiceProvider[]; held: AgentService[] } | 'failed' | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(() => {
    Promise.all([client.services(), client.agentServices(agent.id)]).then(
      ([services, held]) => setList({ services, held }),
      () => setList('failed'),
    )
  }, [client, agent.id])
  useEffect(load, [load])
  const connection = (id: string) => (list && list !== 'failed' ? (list.held.find((h) => h.service.id === id) ?? null) : null)
  const opened = list && list !== 'failed' ? list.services.find((s) => s.id === open) : undefined
  return (
    <>
      <Text accessibilityRole="header" style={{ marginTop: 8, fontFamily: fonts.display, fontSize: 20, color: c.ink }}>
        Its services
      </Text>
      {list === 'failed' ? (
        <Body muted>{`${agent.name}’s services could not be read just now.`}</Body>
      ) : list ? (
        <>
          <RowCard testID="acard-services">
            {list.services.map((p, i) => {
              const chip = serviceChip(p, connection(p.id))
              const ink = chip === 'Search and book'
              return (
                <Press key={p.id} kind="row" testID="svc-row" accessibilityRole="button" accessibilityLabel={`${p.name}, ${chip}`} onPress={() => setOpen(p.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68 }}>
                  <ServiceTile p={p} />
                  <View style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, borderTopWidth: i ? 1 : 0, borderTopColor: c.hairline }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>{p.name}</Text>
                      {lineOf(p) ? <Text style={{ fontFamily: fonts.ui, fontSize: 13.5, color: c.ink3 }}>{lineOf(p)}</Text> : null}
                    </View>
                    <View testID="svc-chip" style={{ height: 24, justifyContent: 'center', borderRadius: 12, paddingHorizontal: 10, backgroundColor: ink ? c.ink : c.cloud2, boxShadow: ink ? undefined : `inset 0 0 0 1px ${alpha(c.ink, 0.08)}` }}>
                      <Text numberOfLines={1} style={{ fontFamily: fonts.uiMedium, fontSize: 12, color: ink ? c.page : c.ink2 }}>{chip}</Text>
                    </View>
                  </View>
                </Press>
              )
            })}
          </RowCard>
          <Body muted style={{ fontSize: 13.5, paddingHorizontal: 4 }}>{`${agent.name} can use a service only where it says so here. One tap disconnects.`}</Body>
        </>
      ) : null}
      {opened ? <ServiceSheets agent={agent} p={opened} current={connection(opened.id)} onClose={() => setOpen(null)} onChanged={load} /> : null}
    </>
  )
}
