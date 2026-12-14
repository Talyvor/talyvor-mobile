import { BffError, type ChatPerson, formatMinor, type Plan, type PlanItem, type PlanShareShows, type ServiceMoney, type ThreadAttachment, type ThreadPlanOption } from '@talyvor/bff-client'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { Image } from 'expo-image'
import * as ImagePicker from 'expo-image-picker'
import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ScrollView, Share, Text, TextInput, View } from 'react-native'

import {
  ADDED_MAX,
  addFirstLine,
  addLastLine,
  cancelLine,
  cheapestFirst,
  chosenByDay,
  clockAt,
  dayLabel,
  holdsUntil,
  itemsLine,
  KIND_ICON,
  NEVER_LINE,
  planDates,
  planLink,
  planSub,
  stayLine,
  STRIP_LINE,
  withoutMetadata,
} from '../plan-services'
import { bookedInPart } from '../plan-booking'
import { chatDeviceOn, chatsOnThisPhone, openPersonChat, sendPlan } from '../person-chat'
import { useSession } from '../session'
import { fonts, SurfaceContext, useTheme } from '../theme'
import { HOME_MONEY } from './home'
import { Icon, type IconName } from './icon'
import { MoneyLabel } from './money-label'
import { BottomSheet } from './pay-sheet'
import { Press } from './press'
import { Body, Button, Card, Chip, Toggle } from './ui'

// thread-services.tsx — B69.30: Services and Plans, stage 1, in an agent's chat on the phone (talyvor-chat CHAT-DESIGN.md
// section 9, screen 12 up to the plan card, and section 10, screen 16), as the web's B69.27 and B69.29. The options an
// agent found and the plan it made are solid cards drawn from Lens's records (B69.3), never from the agent's words, which
// stay glass bubbles. Every price is the full price with taxes and fees in, with its cancelling terms and its service.
// The + adds a photo (the phone's picker, its EXIF and GPS taken out before it leaves), a PDF or a link (Lens B69.5).
// Nothing here moves money, so nothing here is tangerine. B69.34: a booked option says Booked, and the plan card says
// Booked, Booked in part, "yours to book" and "Booked · no deposit" (suite B69.32).

/** What a press that changed nothing says. */
export const failed = (e: unknown) => (e instanceof BffError && e.status === 401 ? 'Nothing changed. Sign in again, then try once more.' : 'Nothing changed. You can try again.')

/** A line's first letter in lower case, for a term inside a line ("Harbour Trips · free to cancel until 9 Dec"). */
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

export const priceText = (m: ServiceMoney | null) => (m ? formatMinor(m.amount_minor, m.currency) : 'Pay there')

/** An option's picture, or its kind's tile where the service sent none. The picture is the service's own, as Lens kept
 * its address, and loads only over https (as the web's, it is read from the service's host: B69.29's review). */
export function Picture({ it, height, radius = 0 }: { it: PlanItem; height: number; radius?: number }) {
  const { c } = useTheme()
  return it.picture_url?.startsWith('https://') ? (
    <Image source={{ uri: it.picture_url }} accessible={false} contentFit="cover" style={{ width: '100%', height, borderRadius: radius }} />
  ) : (
    <View style={{ width: '100%', height, borderRadius: radius, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      <Icon name={KIND_ICON[it.kind] ?? 'doc'} size={28} color={c.ink3} />
    </View>
  )
}

/** B57.266 — the reference's navBack: back, the title in its middle, and Sandbox (as Who can read what draws it), over an option in full and Compare. */
export function PlanBar({ title }: { title: string }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56 }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 44, right: 96, alignItems: 'center' }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ fontFamily: fonts.display, fontSize: 19, letterSpacing: -0.4, color: c.ink }}>
          {title}
        </Text>
      </View>
      <Press kind="round" accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ width: 36, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="back" size={22} color={c.ink} />
      </Press>
      <View style={{ justifyContent: 'center' }}>
        <MoneyLabel capability={HOME_MONEY} />
      </View>
    </View>
  )
}

/** A solid card on the glass of a chat: what is drawn in it takes the page's own greys, not the glass's see-through ones,
 * so its tiles and panels show as the reference draws them (B57.266). */
export function OnSolid({ children }: { children: ReactNode }) {
  return <SurfaceContext.Provider value="plain">{children}</SurfaceContext.Provider>
}

/** A solid card's buttons keep the chat's look: white with a ring, as the reference's .btn.sec on a card. */
export function ButtonsOnCard({ children }: { children: ReactNode }) {
  return <SurfaceContext.Provider value="glass">{children}</SurfaceContext.Provider>
}

/** "In the plan" with its ringed tick: what an option is, never a button that does nothing. Ink on an option card and in
 * Compare; `outlined` on the option in full, as the reference's `btn sec` there (B57.266). */
export function InThePlan({ outlined }: { outlined?: boolean } = {}) {
  const { c } = useTheme()
  const ink = outlined ? c.ink : c.onPrimary
  return (
    <View testID="in-the-plan" style={{ height: outlined ? 52 : 44, borderRadius: 26, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: outlined ? c.card : c.primary, boxShadow: outlined ? `inset 0 0 0 1px ${c.hairline === 'transparent' ? c.line : c.hairline}` : undefined }}>
      <Icon name="approvals" size={outlined ? 18 : 16} color={ink} />
      <Text style={{ fontFamily: fonts.uiBold, fontSize: outlined ? 16 : 14.5, color: ink }}>In the plan</Text>
    </View>
  )
}

/** B69.34 — "Booked" on an option its service booked: it no longer changes, so it is never a button. B57.286: the success
 * chip with its dot where the button was, and "Not chosen" on the others in its strip, as screen 12 draws them. */
function BookedMark() {
  return (
    <View testID="option-booked" style={{ height: 44, justifyContent: 'center', alignItems: 'flex-start', paddingHorizontal: 4 }}>
      <Chip tone="good" dot>
        Booked
      </Chip>
    </View>
  )
}

function NotChosen() {
  const { c } = useTheme()
  return (
    <View testID="option-not-chosen" style={{ height: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
      <Text style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2 }}>Not chosen</Text>
    </View>
  )
}

/** Choosing an option: it goes in the plan, and any other of its kind that was in the plan goes back to an option. A press
 * while one is on its way sends nothing more. */
export function useChoose(onChanged: () => void) {
  const { client } = useSession()
  const going = useRef(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const choose = async (planId: string, item: string, others: string[]) => {
    if (going.current) return
    going.current = true
    setBusy(true)
    setSaid('')
    try {
      await client.setPlanItem(planId, item, 'chosen')
      for (const o of others) await client.setPlanItem(planId, o, 'option')
    } catch (err) {
      setSaid(failed(err))
    } finally {
      going.current = false
      setBusy(false)
      onChanged()
    }
  }
  return { choose, busy, said }
}

/** Opens an option in full, its own screen (screen 15). */
export const openOption = (o: { plan_id: string; item: { id: string } }) => router.push({ pathname: '/plans/[id]/[item]', params: { id: o.plan_id, item: o.item.id } })

/** An option as the reference's .opt (B57.266): the picture inset in the card with its own corners, the name, the full price,
 * its nights and its cancelling, the service with a link mark, and Choose or "In the plan". The one in the plan wears a
 * 2 px ink ring; the others a hairline. */
function OptionCard(props: { o: ThreadPlanOption; onChoose: () => void; busy: boolean; decided: boolean }) {
  return (
    <OnSolid>
      <OptionCardBody {...props} />
    </OnSolid>
  )
}

function OptionCardBody({ o, onChoose, busy, decided }: { o: ThreadPlanOption; onChoose: () => void; busy: boolean; decided: boolean }) {
  const { c } = useTheme()
  const it = o.item
  const chosen = it.state === 'chosen'
  const small = { fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2, paddingHorizontal: 4 } as const
  return (
    <View
      testID="option-card"
      style={{ width: 206, borderRadius: 20, paddingTop: 8, paddingHorizontal: 8, paddingBottom: 10, gap: 2, backgroundColor: c.page, boxShadow: chosen || it.state === 'booked' ? `0 0 0 2px ${c.ink}` : `0 0 0 1px ${c.line}, 0 14px 28px -24px rgba(17,18,22,0.5)` }}>
      <Press kind="row" accessibilityRole="link" accessibilityLabel={`${it.title}, in full`} onPress={() => openOption(o)} style={{ gap: 2 }}>
        <View style={{ marginBottom: 6 }}>
          <Picture it={it} height={96} radius={14} />
        </View>
        <Text testID="option-title" style={{ paddingHorizontal: 4, fontFamily: fonts.uiBold, fontSize: 15.5, color: c.ink }}>
          {it.title}
        </Text>
      </Press>
      <Text testID="option-price" style={{ paddingHorizontal: 4, paddingVertical: 2, fontFamily: fonts.display, fontSize: 22, letterSpacing: -0.66, color: c.ink, fontVariant: ['tabular-nums'] }}>
        {priceText(it.price)}
      </Text>
      <Text style={small}>{stayLine(it)}</Text>
      <Text testID="option-cancel" style={small}>
        {cancelLine(it)}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4 }}>
        <Icon name="link" size={13} color={c.ink2} />
        <Text testID="option-source" style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2 }}>
          {it.source}
        </Text>
      </View>
      <View style={{ paddingTop: 8 }}>
        <ButtonsOnCard>{it.state === 'booked' ? <BookedMark /> : decided ? <NotChosen /> : chosen ? <InThePlan /> : <Button variant="secondary" label="Choose" accessibilityLabel={`Choose ${it.title}`} disabled={busy} hint="Choosing…" onPress={onChoose} />}</ButtonsOnCard>
      </View>
    </View>
  )
}

/** A strip of options, cheapest first, that scrolls sideways with snap, with its line under it. Choosing one changes the
 * plan and its total at once. */
export function OptionStrip({ strip, onChanged }: { strip: ThreadPlanOption[]; onChanged: () => void }) {
  const { c } = useTheme()
  const { choose, busy, said } = useChoose(onChanged)
  const shown = cheapestFirst(strip)
  // B57.286 — once one of the strip is booked the choice is made: the others say "Not chosen".
  const decided = shown.some((o) => o.item.state === 'booked')
  return (
    <View testID="option-strip" style={{ alignSelf: 'stretch', gap: 6 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={216} decelerationRate="fast" contentContainerStyle={{ gap: 10, paddingVertical: 4, paddingHorizontal: 2 }}>
        {shown.map((o) => (
          <OptionCard
            key={o.item.id}
            o={o}
            busy={busy}
            decided={decided}
            onChoose={() =>
              void choose(
                o.plan_id,
                o.item.id,
                shown.filter((x) => x !== o && x.item.state === 'chosen').map((x) => x.item.id),
              )
            }
          />
        ))}
      </ScrollView>
      <Text style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2 }}>{STRIP_LINE}</Text>
      {said ? <Text style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink }}>{said}</Text> : null}
    </View>
  )
}

function FactLine({ term, children, first, testID }: { term: string; children: ReactNode; first?: boolean; testID?: string }) {
  const { c } = useTheme()
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>{term}</Text>
      {children}
    </View>
  )
}

/** B69.35 — "Tickets and booking codes", the row on a booked plan's card (screen 18's way in). B57.290: on the phone,
 * where they are kept and open with no signal, its line is the reference's "<n> items · work without signal" (chat4.js),
 * and the row is its ink .tix. */
export const ticketsLine = (n: number) => `${n} item${n === 1 ? '' : 's'} · work without signal`

function TicketsRow({ plan }: { plan: Plan }) {
  const { c } = useTheme()
  const n = (plan.items ?? []).filter((i) => i.state === 'booked').length
  if (!n) return null
  return (
    <Press
      kind="row"
      testID="plan-tickets"
      accessibilityRole="link"
      accessibilityLabel={`Tickets and booking codes, ${ticketsLine(n)}`}
      onPress={() => router.push({ pathname: '/plans/[id]/tickets', params: { id: plan.id } })}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.ink }}>
      <Icon name="ticket" size={20} color={c.page} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: fonts.uiBold, fontSize: 14.5, color: c.page }}>Tickets and booking codes</Text>
        <Text style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.page, opacity: 0.76 }}>{ticketsLine(n)}</Text>
      </View>
      <Icon name="chev" size={16} color={c.page} />
    </Press>
  )
}

/** The plan card (CHAT-DESIGN.md section 9): "Plan" and its chip, the title, its dates and people, each day with what is
 * chosen for it, the total with taxes and fees in, each person's part, how long the prices hold, and "Share this plan". */
export function PlanCard(props: { plan: Plan; onShare?: (plan: Plan) => void; agentName?: string }) {
  return (
    <OnSolid>
      <PlanCardBody {...props} />
    </OnSolid>
  )
}

function PlanCardBody({ plan, onShare, agentName }: { plan: Plan; onShare?: (plan: Plan) => void; agentName?: string }) {
  const { c } = useTheme()
  const days = chosenByDay(plan)
  const chosen = days.flatMap((d) => d.items)
  // B69.34 — a booked item stays on the card, saying so; with part of the plan booked, the rest is the owner's to book.
  const holds = holdsUntil(chosen.filter((i) => i.state === 'chosen'))
  const booked = plan.status === 'booked'
  const inPart = bookedInPart(plan)
  const sub = planSub(plan)
  // B57.286 — booked in part, the facts say what the agent books now: the booked items' prices, in each total's currency.
  const booksNow = (currency: string) => chosen.filter((i) => i.state === 'booked' && i.price?.currency === currency).reduce((n, i) => n + (i.price?.amount_minor ?? 0), 0)
  // As screen 12 draws an item's line: a booked one with nothing to pay "Booked · no deposit", one still the owner's
  // "yours to book", otherwise its service and its terms.
  const itemLine = (it: PlanItem) =>
    it.state === 'booked' && !(it.price && it.price.amount_minor > 0) ? 'Booked · no deposit' : `${it.source} · ${it.state !== 'booked' && inPart ? 'yours to book' : lowerFirst(cancelLine(it))}`
  return (
    <View testID="plan-card" style={{ alignSelf: 'flex-start', width: 340, maxWidth: '100%', borderRadius: 22, padding: 16, gap: 12, backgroundColor: c.page, boxShadow: '0 1px 2px rgba(17,18,22,0.06), 0 10px 28px rgba(17,18,22,0.07)' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="doc" size={16} color={c.ink2} />
        <Text style={{ flex: 1, fontFamily: fonts.uiBold, fontSize: 12, letterSpacing: 0.6, color: c.ink2 }}>PLAN</Text>
        {booked ? (
          <Chip tone="good" dot>
            Booked
          </Chip>
        ) : inPart ? (
          <Chip tone="good" dot>
            Booked in part
          </Chip>
        ) : plan.status === 'cancelled' ? (
          <Chip>Cancelled</Chip>
        ) : (
          <Chip dot>Not booked yet</Chip>
        )}
      </View>
      <View style={{ gap: 2 }}>
        <Text style={{ fontFamily: fonts.display, fontSize: 21, color: c.ink }}>{plan.title}</Text>
        {sub ? <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>{sub}</Text> : null}
      </View>
      {!chosen.length ? (
        <Text testID="plan-empty" style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
          Nothing is in the plan yet. Choose an option and it shows here.
        </Text>
      ) : (
        days.map(({ day, items }) => (
          <View key={day || 'any'} testID="plan-day" style={{ gap: 6 }}>
            {day ? <Text style={{ fontFamily: fonts.uiBold, fontSize: 11.5, letterSpacing: 0.6, color: c.ink3 }}>{dayLabel(day)}</Text> : null}
            {items.map((it) => (
              <Press key={it.id} kind="row" testID="plan-item" accessibilityRole="link" accessibilityLabel={`${it.title}, in full`} onPress={() => openOption({ plan_id: plan.id, item: it })} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
                  <Icon name={KIND_ICON[it.kind] ?? 'doc'} size={18} color={c.ink} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={2} style={{ fontFamily: fonts.uiBold, fontSize: 14.5, color: c.ink }}>
                    {it.title}
                  </Text>
                  <Text numberOfLines={2} style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2 }}>
                    {itemLine(it)}
                  </Text>
                </View>
                <Text testID="plan-item-price" style={{ fontFamily: fonts.uiBold, fontSize: 14.5, color: c.ink, fontVariant: ['tabular-nums'] }}>
                  {priceText(it.price)}
                </Text>
              </Press>
            ))}
          </View>
        ))
      )}
      {(plan.totals ?? []).length > 0 ? (
        <View testID="plan-facts" style={{ borderRadius: 16, paddingHorizontal: 14, paddingVertical: 4, backgroundColor: c.cloud, boxShadow: `inset 0 0 0 1px ${c.line}` }}>
          {(plan.totals ?? []).map((t, i) => (
            <View key={t.currency}>
              <FactLine term="Total, taxes and fees in" first={i === 0}>
                <Text testID="plan-total" style={{ fontFamily: fonts.display, fontSize: 17, color: c.ink, fontVariant: ['tabular-nums'] }}>
                  {formatMinor(t.total_minor, t.currency)}
                </Text>
              </FactLine>
              {plan.people > 1 ? (
                <FactLine term="Each person">
                  <Text testID="plan-each" style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: c.ink, fontVariant: ['tabular-nums'] }}>
                    {formatMinor(t.each_person_minor, t.currency)}
                  </Text>
                </FactLine>
              ) : null}
              {inPart && agentName ? (
                <FactLine term={`${agentName} books now`} testID="plan-books-now">
                  <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: c.ink, fontVariant: ['tabular-nums'] }}>{formatMinor(booksNow(t.currency), t.currency)}</Text>
                </FactLine>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      {holds && !booked ? (
        <View testID="plan-holds" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="clock" size={14} color={c.ink2} />
          <Text style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink2 }}>{`These prices hold until ${clockAt(holds)}.`}</Text>
        </View>
      ) : null}
      <TicketsRow plan={plan} />
      {onShare && plan.status !== 'cancelled' ? (
        <ButtonsOnCard>
          <Button variant="secondary" icon="share" label="Share this plan" onPress={() => onShare(plan)} />
        </ButtonsOnCard>
      ) : null}
    </View>
  )
}

/** What the + adds to the next message: a photo or PDF already kept by Lens, or a link. */
export type Added = { kind: 'file'; attachment: ThreadAttachment; name: string } | { kind: 'link'; url: string }

/** A web address the + takes as a link. */
export const linkOK = (url: string) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url.trim())

/** The + sheet, "Add to this chat" (CHAT-DESIGN.md section 9): its first line, a photo or a screenshot (the phone's own
 * picker), a file, a link, and its locked last line. A photo leaves the phone without its EXIF and GPS; Lens keeps it as
 * it is chosen, and it goes to the agent with the next message. */
export function AddSheet({ open, onClose, agentId, agentName, room, onAdded }: { open: boolean; onClose: () => void; agentId: string; agentName: string; room: number; onAdded: (a: Added) => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const [linking, setLinking] = useState(false)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const close = () => {
    setLinking(false)
    setLink('')
    setSaid('')
    onClose()
  }
  const full = room <= 0
  const keep = async (bytes: Uint8Array<ArrayBuffer>, name: string) => {
    const attachment = await client.attachToAgent(agentId, bytes)
    onAdded({ kind: 'file', attachment, name })
    close()
  }
  const run = async (pick: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setSaid('')
    try {
      await pick()
    } catch (err) {
      setSaid(err instanceof BffError && err.status === 401 ? 'Not added. Sign in again, then try once more.' : err instanceof BffError && err.message ? err.message : 'Not added. You can try again.')
    } finally {
      setBusy(false)
    }
  }
  const photo = () =>
    run(async () => {
      const got = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, exif: false })
      const p = got.canceled ? undefined : got.assets?.[0]
      if (!p) return
      await keep(withoutMetadata(await new File(p.uri).bytes()), p.fileName ?? 'Photo')
    })
  const file = () =>
    run(async () => {
      const got = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true })
      const f = got.canceled ? undefined : got.assets?.[0]
      if (!f) return
      await keep(await new File(f.uri).bytes(), f.name)
    })
  // B57.266 — the reference's SH.attach: the title with Sandbox, its first line, the three rows in one card, the locked
  // line and "Not now".
  const rows: { icon: IconName; title: string; line: string; onPress: () => void; disabled: boolean }[] = [
    { icon: 'image', title: 'A photo or a screenshot', line: `${agentName} finds the place in it`, onPress: () => void photo(), disabled: full || busy },
    { icon: 'doc', title: 'A file', line: 'A booking, a programme, a list', onPress: () => void file(), disabled: full || busy },
    { icon: 'link', title: 'A link', line: 'A place, an event, a listing', onPress: () => setLinking(true), disabled: full },
  ]
  return (
    <BottomSheet visible={open} onClose={close} testID="add-sheet" edge={false}>
      <SheetTitle>Add to this chat</SheetTitle>
      <Text testID="add-first-line" style={{ fontFamily: fonts.ui, fontSize: 15, lineHeight: 21, color: c.ink2 }}>
        {addFirstLine(agentName)}
      </Text>
      <RowCard testID="add-rows">
        {rows.map((r, i) => (
          <SheetRow key={r.title} first={i === 0} icon={r.icon} title={r.title} line={r.line} disabled={r.disabled} onPress={r.onPress} />
        ))}
      </RowCard>
      {linking ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput
            autoFocus
            accessibilityLabel="The link"
            placeholder="https://"
            placeholderTextColor={c.ink3}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            maxLength={2000}
            value={link}
            onChangeText={setLink}
            style={{ flex: 1, height: 52, borderRadius: 26, borderWidth: 1.5, borderColor: c.control, paddingHorizontal: 16, fontFamily: fonts.ui, fontSize: 16, color: c.ink }}
          />
          <Button
            small
            primary
            label="Add"
            disabled={!linkOK(link)}
            hint="Write a web address first"
            onPress={() => {
              onAdded({ kind: 'link', url: link.trim() })
              close()
            }}
          />
        </View>
      ) : null}
      {full ? <Body muted>{`A message holds ${ADDED_MAX} at most. Send this one first.`}</Body> : null}
      {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
      <View testID="add-last-line" style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
        <Icon name="lock" size={14} color={c.ink2} />
        <Text style={{ flex: 1, fontFamily: fonts.ui, fontSize: 13.5, lineHeight: 19, color: c.ink2 }}>{addLastLine(agentName)}</Text>
      </View>
      <Button variant="secondary" label="Not now" onPress={close} />
    </BottomSheet>
  )
}

/** What waits to go with the next message, above the message box, each with its x. */
export function AddedRow({ added, onRemove }: { added: readonly Added[]; onRemove: (i: number) => void }) {
  const { c } = useTheme()
  if (!added.length) return null
  return (
    <View testID="added" accessibilityLabel="Added to this message" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 8 }}>
      {added.map((a, i) => (
        <View key={a.kind === 'link' ? `l:${a.url}:${i}` : a.attachment.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, maxWidth: 240, borderRadius: 17, paddingLeft: 12, paddingRight: 2, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}>
          <Icon name={a.kind === 'link' ? 'globe' : a.attachment.kind === 'pdf' ? 'doc' : 'image'} size={14} color={c.ink} />
          <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.ui, fontSize: 14, color: c.ink }}>
            {a.kind === 'link' ? a.url : a.name}
          </Text>
          <Press kind="round" accessibilityRole="button" accessibilityLabel="Take it out" hitSlop={8} onPress={() => onRemove(i)} style={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" size={14} color={c.ink2} />
          </Press>
        </View>
      ))}
    </View>
  )
}

/** A message's photos, PDFs and links, on top of its words in the bubble. A link is its words, which can be copied: the app
 * never opens or fetches an address it was given. */
export function Attachments({ agentId, list, mine }: { agentId: string; list: readonly ThreadAttachment[]; mine: boolean }) {
  const { client } = useSession()
  const { c } = useTheme()
  const ink = mine ? c.page : c.ink
  return (
    <View testID="bubble-attachments" style={{ gap: 6, marginBottom: 4 }}>
      {list.map((a) =>
        a.kind === 'photo' ? (
          <Image key={a.id} testID="bubble-photo" accessibilityLabel="Your photo" source={client.attachmentSource(agentId, a.id)} contentFit="cover" style={{ width: 240, maxWidth: '100%', height: 132, borderRadius: 14 }} />
        ) : a.kind === 'pdf' ? (
          <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="doc" size={16} color={ink} />
            <Text style={{ fontFamily: fonts.uiBold, fontSize: 14, color: ink }}>PDF</Text>
          </View>
        ) : (
          <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <Icon name="globe" size={16} color={ink} />
            <Text selectable numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.ui, fontSize: 14, color: ink }}>
              {a.url}
            </Text>
          </View>
        ),
      )}
    </View>
  )
}

/** A sheet's title with the Sandbox label at its end, as the reference's sheets draw it (B57.266). */
export function SheetTitle({ children }: { children: string }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <Text accessibilityRole="header" style={{ flexShrink: 1, fontFamily: fonts.display, fontSize: 24, color: c.ink }}>
        {children}
      </Text>
      <MoneyLabel capability={HOME_MONEY} />
    </View>
  )
}

/** A sheet's rows in one frosted card, as the reference's .card of rows (B57.265's PickCard). */
export function RowCard({ testID, children }: { testID?: string; children: ReactNode }) {
  return (
    <Card tight testID={testID}>
      <View style={{ marginVertical: -10, marginHorizontal: -2 }}>{children}</View>
    </Card>
  )
}

/** The round tile at a row's start. */
export function RowTile({ icon }: { icon: IconName }) {
  const { c } = useTheme()
  return (
    <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud }}>
      <Icon name={icon} size={20} color={c.ink} />
    </View>
  )
}

/** One row of a sheet's card: its tile, the title and its line, and the chevron or what sits at its end, with a hairline
 * over every row but the first. */
export function SheetRow({ icon, tile, title, line, end, onPress, disabled, first, testID }: { icon: IconName; tile?: ReactNode; title: string; line: string; end?: ReactNode; onPress?: () => void; disabled?: boolean; first?: boolean; testID?: string }) {
  const { c } = useTheme()
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, opacity: disabled ? 0.45 : 1 }}>
      {tile ?? <RowTile icon={icon} />}
      <View style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, borderTopWidth: first ? 0 : 1, borderTopColor: c.hairline }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>{title}</Text>
          <Text style={{ fontFamily: fonts.ui, fontSize: 13.5, color: c.ink3 }}>{line}</Text>
        </View>
        {end ?? (onPress ? <Icon name="chev" size={16} color={c.ink3} /> : null)}
      </View>
    </View>
  )
  return onPress ? (
    <Press kind="row" testID={testID} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}>
      {body}
    </Press>
  ) : (
    body
  )
}

/** A switch on a sheet's card with its tile, as the reference's "What the page shows" rows. */
export function SwitchRow({ icon, first, ...toggle }: { icon: IconName; first?: boolean } & Parameters<typeof Toggle>[0]) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68 }}>
      <RowTile icon={icon} />
      <View style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', justifyContent: 'center', paddingVertical: 11, borderTopWidth: first ? 0 : 1, borderTopColor: c.hairline }}>
        <Toggle {...toggle} />
      </View>
    </View>
  )
}

function ShareSection({ title, children }: { title: string; children: ReactNode }) {
  const { c } = useTheme()
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 19, color: c.ink }}>
        {title}
      </Text>
      <RowCard>{children}</RowCard>
    </View>
  )
}

/** At most this many of the person's contacts in "In Talyvor". */
const SHARE_PEOPLE_MAX = 5

/** A contact's initials in a row's tile, as the reference's share rows draw them (.av: cloud-2, 15 bold in ink-2; B57.268). */
function InitialsTile({ name }: { name: string }) {
  const { c } = useTheme()
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
  return (
    <View testID="plan-share-person-tile" style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink2 }}>{letters}</Text>
    </View>
  )
}

/** "Share this plan" (CHAT-DESIGN.md section 10, screen 16): a preview; "In Talyvor": the person's contacts, each of whom
 * gets the plan's live card in the encrypted chat with them (B69.38; the message carries only the link), and a group,
 * which waits for a plan in a group (B69.36), so it says so and is off; "Outside Talyvor": "Share a link" through the phone's own
 * share sheet, and "See the page" as a person outside Talyvor opens it; "What the page shows": Prices, Who is going and,
 * once shared, "The link is on". Lens keeps the link and decides what its page carries (B69.4). */
export function PlanShareSheet({ plan, onClose }: { plan: Plan | null; onClose: () => void }) {
  return plan ? <ShareSheet key={plan.id} plan={plan} onClose={onClose} /> : null
}

function ShareSheet({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const [live, setLive] = useState<{ token: string; shows: PlanShareShows } | null>(null)
  const [read, setRead] = useState(false)
  // Before there is a link the switches are this sheet's own: Prices on and Who is going off, as the design draws them.
  const [draft, setDraft] = useState<PlanShareShows>({ prices: true, who: false })
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const going = useRef(false)
  const planId = plan.id
  // B69.38 — the contacts a live card can go to: only where this phone has its encrypted chats on.
  const [people, setPeople] = useState<ChatPerson[]>([])
  useEffect(() => {
    if (!chatsOnThisPhone()) return
    let on = true
    void (async () => {
      if (!(await chatDeviceOn())) return
      const got = await client.chatContacts()
      if (on) setPeople((got.contacts ?? []).slice(0, SHARE_PEOPLE_MAX))
    })().catch(() => undefined)
    return () => {
      on = false
    }
  }, [client])
  useEffect(() => {
    let on = true
    client.planShare(planId).then(
      (s) => on && (setLive(s), setRead(true)),
      () => on && (setRead(true), setSaid('The link could not be read just now.')),
    )
    return () => {
      on = false
    }
  }, [client, planId])
  const shows = live?.shows ?? draft
  const act = async (fn: () => Promise<void>) => {
    if (going.current) return
    going.current = true
    setBusy(true)
    setSaid('')
    try {
      await fn()
    } catch (err) {
      setSaid(failed(err))
    } finally {
      going.current = false
      setBusy(false)
    }
  }
  const set = (k: keyof PlanShareShows, on: boolean) => {
    const next = { ...shows, [k]: on }
    if (!live) return setDraft(next)
    void act(async () => setLive(await client.sharePlan(plan.id, next)))
  }
  const shareLink = () =>
    act(async () => {
      const s = live ?? (await client.sharePlan(plan.id, shows))
      setLive(s)
      const link = planLink(s.token)
      await Share.share({ message: link, url: link, title: plan.title })
    })
  const toPerson = (p: ChatPerson) =>
    act(async () => {
      const s = live ?? (await client.sharePlan(plan.id, shows))
      setLive(s)
      await openPersonChat(client, p.id)
      await sendPlan(client, p.id, s.token)
      onClose()
      router.push({ pathname: '/people/[id]', params: { id: p.id } })
    })
  const seePage = () => live && void WebBrowser.openBrowserAsync(planLink(live.token))
  const off = () =>
    act(async () => {
      await client.unsharePlan(plan.id)
      setLive(null)
    })
  const chosen = (plan.items ?? []).filter((i) => i.state === 'chosen')
  const picture = chosen.find((i) => i.picture_url)
  return (
    <BottomSheet visible onClose={onClose} testID="plan-share-sheet" edge={false}>
      <SheetTitle>Share this plan</SheetTitle>
      <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: 18, paddingBottom: 4 }}>
        <View testID="plan-share-preview" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, padding: 8, backgroundColor: c.cloud }}>
          <View style={{ width: 64, height: 52, borderRadius: 12, overflow: 'hidden' }}>{picture ? <Picture it={picture} height={52} radius={12} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}><Icon name="doc" size={22} color={c.ink3} /></View>}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontFamily: fonts.uiBold, fontSize: 15.5, color: c.ink }}>
              {plan.title}
            </Text>
            <Text testID="plan-share-preview-line" numberOfLines={1} style={{ fontFamily: fonts.ui, fontSize: 13, color: c.ink2 }}>
              {[planDates(plan.days ?? []), itemsLine(chosen.length)].filter(Boolean).join(' · ')}
            </Text>
          </View>
        </View>
        <ShareSection title="In Talyvor">
          {people.map((p, i) => (
            <SheetRow key={p.id} first={i === 0} testID="plan-share-person" icon="chat" tile={<InitialsTile name={p.name || p.handle} />} title={p.name || p.handle} line="Gets a live card in your chat" onPress={() => void toPerson(p)} disabled={busy || !read} />
          ))}
          <SheetRow first={!people.length} icon="chat" title="A group" line="A group gets a live card once plans in a group open." end={<Chip>Not yet</Chip>} />
        </ShareSection>
        <ShareSection title="Outside Talyvor">
          <SheetRow first testID="plan-share-link" icon="share" title={live ? 'Share the link again' : 'Share a link'} line="Messages, email, any app on your phone" onPress={() => void shareLink()} disabled={busy || !read} />
          <SheetRow testID="plan-share-see" icon="globe" title="See the page" line={live ? 'What a person outside Talyvor opens' : 'Once the link is on, what a person outside Talyvor opens'} onPress={seePage} disabled={!live} />
        </ShareSection>
        <ShareSection title="What the page shows">
          <SwitchRow first icon="tag" label="Prices" sub="The total and each person’s part" value={shows.prices} onValueChange={(on) => set('prices', on)} disabled={busy || !read} />
          <SwitchRow icon="users" label="Who is going" sub="A name shows only if that person agrees" value={shows.who} onValueChange={(on) => set('who', on)} disabled={busy || !read} />
          {live ? <SwitchRow icon="link" label="The link is on" sub="Switch it off and the page is gone" value onValueChange={(on) => !on && void off()} disabled={busy} /> : null}
        </ShareSection>
        <View testID="plan-share-never" style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
          <Icon name="lock" size={14} color={c.ink2} />
          <Text style={{ flex: 1, fontFamily: fonts.ui, fontSize: 13.5, lineHeight: 19, color: c.ink2 }}>{NEVER_LINE}</Text>
        </View>
        {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
        <Button variant="secondary" label="Done" onPress={onClose} />
      </ScrollView>
    </BottomSheet>
  )
}
