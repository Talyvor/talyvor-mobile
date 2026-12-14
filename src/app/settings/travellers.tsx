import { BffError, refusalText, type Traveller, type TravellerDetails } from '@talyvor/bff-client'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Text, View } from 'react-native'

import { Icon } from '@/components/icon'
import { BottomSheet } from '@/components/pay-sheet'
import { PlanBar, RowCard, SheetRow, SheetTitle } from '@/components/thread-services'
import { Body, Button, Card, Field, Screen, useLoad } from '@/components/ui'
import { biometricName, keyGone, keyGoneText, signWithThisPhone } from '@/keys'
import { useSession } from '@/session'
import { fonts, useTheme } from '@/theme'

// B69.35 — screen 20 on the phone, "Traveller details", opened from You (talyvor-chat CHAT-DESIGN.md section 10, the
// web's suite B69.33 in Settings). The travellers Lens keeps locked (B69.7), each read back masked with every detail
// "On file"; "Add a traveller", whose details go once to Lens's locked store and nowhere else; what an agent sees and
// never sees; and "Who received them". A traveller's sheet keeps every detail "On file" until Face ID: this phone's key
// signs exactly Lens's show challenge for that traveller (B69.48), and the details are shown until Hide, the sheet
// closing or the app leaving the screen. They live in the sheet's memory only: never kept on the phone, logged or put in a
// crash report. A role Lens refuses gets nothing.
// B57.290 — drawn as the reference's screen 20 (talyvor-chat chat4.js travBody and SH.traveller): Pocket's rows with a
// person's initials, "What <agent> sees" as the agent's bubble over its facts card, and the traveller's sheet with its
// title and Sandbox, every detail in a facts card, and Done beside the others, not the page's one main button.

/** The body under the lock (CHAT-DESIGN.md section 10, word for word, as the web). */
export const LOCKED_LINE = 'Sent straight to the service when you book. Never through a chat, and never to the company that runs an agent’s AI.'

/** What a traveller's sheet calls each detail Lens keeps (Lens B69.7's on_file names, as the web's sheet). */
const FIELD_LABELS: [string, string][] = [
  ['name', 'Name as on the passport'],
  ['passport_number', 'Passport number'],
  ['passport_expiry', 'Valid to'],
  ['date_of_birth', 'Date of birth'],
  ['nationality', 'Nationality'],
  ['loyalty', 'Loyalty numbers'],
]

/** A detail as Face ID shows it. */
function shownValue(key: string, d: TravellerDetails): string {
  switch (key) {
    case 'name':
      return `${d.given_names} ${d.surname}`.trim()
    case 'loyalty':
      return (d.loyalty ?? []).map((l) => `${l.programme} ${l.number}`).join(', ')
    default:
      return (d as unknown as Record<string, string | undefined>)[key] ?? ''
  }
}

/** "Maya and Dana". */
const andList = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/** A letter from each of the first two words, as Chats draws a face ("Harbour Trips" is HT). */
function Initials({ name }: { name: string }) {
  const { c } = useTheme()
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
  return (
    <View testID="initials-tile" style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
      <Text style={{ fontFamily: fonts.uiBold, fontSize: 15, color: c.ink2 }}>{letters}</Text>
    </View>
  )
}

function Heading({ children }: { children: string }) {
  const { c } = useTheme()
  return (
    <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 21, color: c.ink, marginTop: 8 }}>
      {children}
    </Text>
  )
}

/** The reference's facts: a card of term and value lines. */
function Facts({ children }: { children: ReactNode }) {
  const { c } = useTheme()
  return <View style={{ borderRadius: 18, paddingHorizontal: 16, backgroundColor: c.page, boxShadow: `0 0 0 1px ${c.line}` }}>{children}</View>
}

function Fact({ term, value, first }: { term: string; value: string; first?: boolean }) {
  const { c } = useTheme()
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, minHeight: 50, paddingVertical: 13, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Text style={{ flexShrink: 0, fontFamily: fonts.ui, fontSize: 15, color: c.ink2 }}>{term}</Text>
      <Text testID="traveller-fact" style={{ flexShrink: 1, textAlign: 'right', fontFamily: fonts.uiMedium, fontSize: 15, color: c.ink }}>
        {value}
      </Text>
    </View>
  )
}

const showWith = `Show with ${biometricName === 'Face ID' ? 'Face ID' : 'your fingerprint'}`

/** Why nothing was shown, in words. Never what was typed or kept. */
function showRefusal(err: unknown): string {
  if (keyGone(err)) return keyGoneText
  if (err instanceof BffError && err.status === 409) return `Turn on approving with ${biometricName} on this phone to see a traveller’s details.`
  if (err instanceof BffError) return refusalText(err)
  if (err instanceof Error && /is (not on|off) for this/.test(err.message)) return `${err.message.charAt(0).toUpperCase()}${err.message.slice(1)}`
  return 'Nothing was shown. You can try again.'
}

/** One traveller: every detail "On file" until Face ID, then the details until Hide or the sheet closes. */
function TravellerSheet({ t, onClose, onRemoved }: { t: Traveller; onClose: () => void; onRemoved: () => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const [shown, setShown] = useState<TravellerDetails | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const asking = useRef(false)
  // Leaving the app hides them again, as Hide does.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s !== 'active' && setShown(null))
    return () => sub.remove()
  }, [])
  const show = async () => {
    if (asking.current) return
    asking.current = true
    setBusy(true)
    setSaid('')
    try {
      const { challenge } = await client.travellerShowChallenge(t.id)
      const assertion = await signWithThisPhone(client, challenge, `Show ${t.first_name}’s details`)
      setShown(await client.showTraveller(t.id, assertion))
    } catch (err) {
      setSaid(showRefusal(err))
    } finally {
      asking.current = false
      setBusy(false)
    }
  }
  const remove = async () => {
    setBusy(true)
    setSaid('')
    try {
      await client.removeTraveller(t.id)
      onRemoved()
    } catch {
      setSaid('Nothing changed. You can try again.')
      setBusy(false)
    }
  }
  const ends = t.passport?.match(/ends (\S+)$/)?.[1]
  const facts = FIELD_LABELS.filter(([k]) => t.fields?.[k])
  return (
    <BottomSheet visible onClose={onClose} edge={false} testID="traveller-sheet">
      <View style={{ gap: 14 }}>
        <SheetTitle>{t.first_name}</SheetTitle>
        <Facts>
          {facts.map(([k, label], i) => (
            <Fact key={k} first={i === 0} term={label} value={shown ? shownValue(k, shown) : k === 'passport_number' && ends ? `On file, ends ${ends}` : (t.fields?.[k] ?? 'On file')} />
          ))}
        </Facts>
        {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
        {shown ? (
          <Button variant="secondary" icon="eye" label="Hide" onPress={() => setShown(null)} />
        ) : (
          <Button variant="secondary" icon="faceid" label={showWith} disabled={busy} onPress={() => void show()} />
        )}
        <Button variant="secondary" label="Remove" disabled={busy} onPress={() => void remove()} />
        <Button variant="secondary" label="Done" onPress={onClose} />
      </View>
    </BottomSheet>
  )
}

const EMPTY: TravellerDetails = { given_names: '', surname: '', date_of_birth: '', nationality: '', passport_number: '', passport_expiry: '' }

/** Add a traveller: the details go once to Lens's locked store. Nothing typed is remembered, suggested or kept here. */
function AddTravellerSheet({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const { client } = useSession()
  const { c } = useTheme()
  const [form, setForm] = useState<TravellerDetails>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const field = (k: keyof Omit<TravellerDetails, 'loyalty'>, label: string, placeholder?: string) => (
    <Field
      label={label}
      value={form[k] ?? ''}
      onChangeText={(v) => setForm((f) => ({ ...f, [k]: v }))}
      placeholder={placeholder}
      autoComplete="off"
      autoCorrect={false}
      autoCapitalize={k === 'given_names' || k === 'surname' || k === 'nationality' ? 'words' : 'characters'}
      importantForAutofill="no"
      textContentType="none"
      spellCheck={false}
    />
  )
  const keep = async () => {
    setBusy(true)
    setSaid('')
    try {
      const out = Object.fromEntries(Object.entries(form).filter(([, v]) => typeof v === 'string' && v.trim() !== '')) as unknown as TravellerDetails
      await client.addTraveller(out)
      setForm(EMPTY)
      onAdded()
    } catch (err) {
      const why = err instanceof BffError && err.status === 400 ? err.sentence.replace(/^economy: traveller: /, '') : ''
      setSaid(why ? `${why.charAt(0).toUpperCase()}${why.slice(1)}${why.endsWith('.') ? '' : '.'}` : 'Nothing was kept. You can try again.')
      setBusy(false)
    }
  }
  return (
    <BottomSheet visible onClose={onClose} edge={false} testID="add-traveller">
      <View style={{ gap: 12 }}>
        <SheetTitle>Add a traveller</SheetTitle>
        <Body muted>{LOCKED_LINE}</Body>
        {field('given_names', 'Given names')}
        {field('surname', 'Surname')}
        {field('date_of_birth', 'Date of birth', 'YYYY-MM-DD')}
        {field('nationality', 'Nationality')}
        {field('passport_number', 'Passport number')}
        {field('passport_expiry', 'Valid to', 'YYYY-MM-DD')}
        {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
        <Button primary label="Keep it locked" disabled={busy || !form.given_names.trim() || !form.surname.trim()} onPress={() => void keep()} />
        <Button variant="secondary" label="Not now" onPress={onClose} />
      </View>
    </BottomSheet>
  )
}

export default function TravellersScreen() {
  const { client } = useSession()
  const { c } = useTheme()
  const load = useCallback(async () => {
    const travellers = await client.travellers()
    const [sends, book] = await Promise.all([client.travellerSends().catch(() => null), client.book().catch(() => null)])
    return { travellers, sends, agents: book?.agents ?? [] }
  }, [client])
  const { data, error, loading, reload } = useLoad(load)
  const [open, setOpen] = useState<Traveller | null>(null)
  const [adding, setAdding] = useState(false)
  const refused = error instanceof BffError && (error.status === 403 || error.status === 404)
  const agent = data?.agents.length === 1 ? data.agents[0]!.name : ''
  const names = andList((data?.travellers ?? []).map((t) => t.first_name))

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <PlanBar title="Traveller details" />
      {refused ? <Body muted>Only the account’s owner keeps traveller details.</Body> : null}
      {error && !refused && !data ? <Body style={{ color: c.danger }}>Your travellers could not be read just now. Pull down to try again.</Body> : null}
      {loading && !data ? <Body muted>Reading your travellers…</Body> : null}
      {data ? (
        <View testID="travellers" style={{ gap: 14 }}>
          <View style={{ gap: 8 }}>
            <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: c.ink }}>
              <Icon name="lock" size={22} color={c.page} />
            </View>
            <Text style={{ fontFamily: fonts.display, fontSize: 27, color: c.ink }}>Kept locked in Talyvor.</Text>
            <Text style={{ fontFamily: fonts.ui, fontSize: 16, lineHeight: 23, color: c.ink2 }}>{LOCKED_LINE}</Text>
          </View>
          <Heading>Travellers</Heading>
          <RowCard>
            {data.travellers.map((t, i) => (
              <SheetRow key={t.id} first={i === 0} icon="user" tile={<Initials name={t.first_name} />} title={t.first_name} line={t.passport ?? 'On file'} onPress={() => setOpen(t)} />
            ))}
            <SheetRow first={!data.travellers.length} icon="plus" title="Add a traveller" line="Type it as on the passport" onPress={() => setAdding(true)} />
          </RowCard>
          <Heading>{agent ? `What ${agent} sees` : 'What your agents see'}</Heading>
          <Card white>
            {names ? (
              <View testID="agent-sees-line" style={{ gap: 4, marginBottom: 10, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: c.cloud }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink }}>{agent || 'Your agent'}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, boxShadow: `inset 0 0 0 1px ${c.line}` }}>
                    <Icon name="agents" size={12} color={c.ink2} />
                    <Text style={{ fontFamily: fonts.uiMedium, fontSize: 12, color: c.ink2 }}>AI agent</Text>
                  </View>
                </View>
                <Text style={{ fontFamily: fonts.ui, fontSize: 15.5, lineHeight: 22, color: c.ink }}>{`Traveller details are on file for ${names}, so I can book.`}</Text>
              </View>
            ) : null}
            <Facts>
              <Fact first term={agent ? `${agent} sees` : 'Your agents see'} value="“On file”, and a first name" />
              <Fact term={agent ? `${agent} never sees` : 'Your agents never see'} value="Passport numbers, dates of birth, nationality" />
            </Facts>
          </Card>
          <Heading>Who received them</Heading>
          <RowCard>
            {(data.sends ?? []).length ? (
              (data.sends ?? []).map((s, i) => (
                <SheetRow
                  key={`${s.service_id}-${s.traveller_id}-${i}`}
                  first={i === 0}
                  icon="globe"
                  tile={<Initials name={s.service} />}
                  title={s.service}
                  line={`${s.traveller} · for ${s.plan} · ${new Date(s.sent_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}`}
                />
              ))
            ) : (
              <Text style={{ paddingVertical: 14, fontFamily: fonts.ui, fontSize: 15, color: c.ink2 }}>{data.sends ? 'No service has received them yet.' : 'Who received them could not be read just now.'}</Text>
            )}
          </RowCard>
          <Text style={{ fontFamily: fonts.ui, fontSize: 13.5, lineHeight: 19, color: c.ink2, paddingHorizontal: 4 }}>A service gets them only when you book with it. Remove a traveller and the record is deleted.</Text>
        </View>
      ) : null}
      {open ? (
        <TravellerSheet
          key={open.id}
          t={open}
          onClose={() => setOpen(null)}
          onRemoved={() => {
            setOpen(null)
            reload()
          }}
        />
      ) : null}
      {adding ? (
        <AddTravellerSheet
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false)
            reload()
          }}
        />
      ) : null}
    </Screen>
  )
}
