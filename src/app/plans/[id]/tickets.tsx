import { BffError, type PlanBooking, type PlanItem } from '@talyvor/bff-client'
import { Image } from 'expo-image'
import { File, Paths } from 'expo-file-system'
import { useLocalSearchParams } from 'expo-router'
import * as Sharing from 'expo-sharing'
import { useCallback, useEffect, useState } from 'react'
import { Text, View } from 'react-native'

import { Icon } from '@/components/icon'
import { BottomSheet } from '@/components/pay-sheet'
import { Press } from '@/components/press'
import { OnSolid, PlanBar } from '@/components/thread-services'
import { Body, Button, Card, Screen, useLoad } from '@/components/ui'
import { toBase64url } from '@/keys'
import { clockAt, KIND_ICON } from '@/plan-services'
import { useSession } from '@/session'
import { keptTicketFile } from '@/ticket-store'
import { addToCalendar, dayOf, holders, KEPT_LINE, loadTickets, onlyYouLine, ticketsCount, ticketsLaidOut, titleAt } from '@/tickets'
import { fonts, useTheme } from '@/theme'

// B69.35 — screen 18 on the phone, "Tickets" (talyvor-chat CHAT-DESIGN.md section 10; tickets.ts says what it holds and
// where it is kept). Opened from "Tickets and booking codes" on a booked plan's card. A booking code and a ticket's code
// are shown here only: never in a log, a crash report or a notice.

/** Standard base64 with its padding, as a data URI needs. */
const base64 = (b: Uint8Array) => {
  const s = toBase64url(b).replace(/-/g, '+').replace(/_/g, '/')
  return s + '='.repeat((4 - (s.length % 4)) % 4)
}

/** A kept ticket's code as a picture: read from the sealed store, drawn from memory, never cached on disk. */
function TicketCode({ ticketId, holder, size }: { ticketId: string; holder: string; size: number }) {
  const { c } = useTheme()
  const [uri, setUri] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void keptTicketFile(ticketId).then((bytes) => {
      if (live && bytes) setUri(`data:image/png;base64,${base64(bytes)}`)
    })
    return () => {
      live = false
    }
  }, [ticketId])
  if (!uri) return null
  return (
    <View style={{ width: size, height: size, borderRadius: 14, padding: 6, backgroundColor: '#FFFFFF', boxShadow: `inset 0 0 0 1px ${c.line}` }}>
      <Image testID="ticket-code" source={{ uri }} cachePolicy="none" contentFit="contain" accessibilityLabel={`The ticket’s code for ${holder}`} style={{ flex: 1 }} />
    </View>
  )
}

/** Opens a kept PDF ticket with the phone's own viewer, from a copy that is deleted again once it closes. */
async function openPdf(ticketId: string): Promise<boolean> {
  const bytes = await keptTicketFile(ticketId)
  if (!bytes) return false
  const file = new File(Paths.cache, 'ticket.pdf')
  if (file.exists) file.delete()
  file.create()
  file.write(bytes)
  try {
    await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Ticket' })
  } finally {
    if (file.exists) file.delete()
  }
  return true
}

/** "Ticket for Maya": a booking's PDF tickets, opened from the phone. */
function PdfTickets({ b, onFail }: { b: PlanBooking; onFail: () => void }) {
  const pdfs = (b.tickets ?? []).filter((t) => t.content_type === 'application/pdf')
  if (!pdfs.length) return null
  return (
    <View style={{ gap: 8 }}>
      {pdfs.map((t) => (
        <Button key={t.id} variant="secondary" icon="ticket" label={t.holder ? `Ticket for ${t.holder}` : 'Ticket'} onPress={() => void openPdf(t.id).then((ok) => (ok ? undefined : onFail()), onFail)} />
      ))}
    </View>
  )
}

const pngOf = (b: PlanBooking) => (b.tickets ?? []).find((t) => t.content_type === 'image/png')

function Heading({ children }: { children: string }) {
  const { c } = useTheme()
  return (
    <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 21, color: c.ink, marginTop: 6 }}>
      {children}
    </Text>
  )
}

export default function TicketsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { client } = useSession()
  const { c } = useTheme()
  const load = useCallback(() => loadTickets(client, id), [client, id])
  const { data, error, loading, reload } = useLoad(load)
  const [open, setOpen] = useState<PlanBooking | null>(null)
  const [said, setSaid] = useState('')
  const refused = error instanceof BffError && (error.status === 403 || error.status === 404)
  const laid = data ? ticketsLaidOut(data) : null
  const it = (b: PlanBooking): PlanItem | undefined => laid?.items.get(b.item_id)
  const calendar = (b: PlanBooking) => {
    setSaid('')
    addToCalendar(b, it(b)).catch(() => setSaid('Your calendar could not be opened. You can try again.'))
  }
  const cantOpen = () => setSaid('This ticket could not be opened. You can try again.')

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <PlanBar title="Tickets" />
      {loading && !data ? <Body muted>Reading your tickets…</Body> : null}
      {refused ? (
        <Body muted>Only the account’s owner sees tickets and booking codes.</Body>
      ) : error && !data ? (
        <Body style={{ color: c.danger }}>Your tickets could not be read just now. Pull down to try again.</Body>
      ) : null}
      {data && laid ? (
        <View testID="tickets" style={{ gap: 14 }}>
          {laid.next ? (
            <OnSolid>
              <View testID="ticket-next" style={{ borderRadius: 22, padding: 16, gap: 14, backgroundColor: c.page, boxShadow: '0 1px 2px rgba(17,18,22,0.06), 0 10px 28px rgba(17,18,22,0.07)' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Icon name={KIND_ICON[laid.next.kind] ?? 'ticket'} size={16} color={c.ink2} />
                  <Text style={{ fontFamily: fonts.uiBold, fontSize: 12, letterSpacing: 0.6, color: c.ink2 }}>{`NEXT · ${dayOf(laid.next, it(laid.next)).toUpperCase()}`}</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <Text style={{ fontFamily: fonts.display, fontSize: 23, color: c.ink }}>{laid.next.title}</Text>
                    <Text style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink2 }}>{[it(laid.next)?.from ? clockAt(it(laid.next)!.from!) : '', it(laid.next)?.where ?? ''].filter(Boolean).join(' · ')}</Text>
                    {holders(laid.next) ? <Text style={{ marginTop: 6, fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>{holders(laid.next)}</Text> : null}
                    {laid.next.booking_code ? (
                      <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
                        Booking <Text style={{ fontFamily: fonts.uiMedium, letterSpacing: 0.4, color: c.ink2 }}>{laid.next.booking_code}</Text>
                      </Text>
                    ) : null}
                  </View>
                  {pngOf(laid.next) ? <TicketCode ticketId={pngOf(laid.next)!.id} holder={pngOf(laid.next)!.holder} size={116} /> : null}
                </View>
                <PdfTickets b={laid.next} onFail={cantOpen} />
                {/* One button until wallet passes are on (Lens B69.18): no Wallet button at all. */}
                <Button variant="secondary" icon="clock" label="Add to calendar" onPress={() => calendar(laid.next!)} />
              </View>
            </OnSolid>
          ) : null}
          <View testID="tickets-kept" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 }}>
            <Icon name="check" size={15} color={c.ink2} />
            <Text style={{ flex: 1, fontFamily: fonts.ui, fontSize: 13.5, color: c.ink2 }}>{KEPT_LINE}</Text>
          </View>
          {said ? <Body style={{ color: c.danger }}>{said}</Body> : null}
          {laid.days.map(([day, list]) => (
            <View key={day} testID="tickets-day" style={{ gap: 8 }}>
              <Heading>{day}</Heading>
              <Card white tight>
                {list.map((b, i) => {
                  const n = (b.tickets ?? []).length
                  return (
                    <Press
                      key={b.id}
                      kind="row"
                      testID="ticket-row"
                      accessibilityRole="button"
                      onPress={() => setOpen(b)}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: c.line }}>
                      <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.cloud2 }}>
                        <Icon name={KIND_ICON[b.kind] ?? 'ticket'} size={18} color={c.ink} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ fontFamily: fonts.uiBold, fontSize: 15.5, color: c.ink }}>{titleAt(b, it(b))}</Text>
                        <Text style={{ fontFamily: fonts.ui, fontSize: 13.5, color: c.ink2 }}>{[holders(b), b.service_name, n ? ticketsCount(n) : ''].filter(Boolean).join(' · ')}</Text>
                      </View>
                      <Icon name="chev" size={16} color={c.ink3} />
                    </Press>
                  )
                })}
              </Card>
            </View>
          ))}
          {laid.codes.length ? (
            <View testID="booking-codes" style={{ gap: 8 }}>
              <Heading>Booking codes</Heading>
              <Card white tight>
                {laid.codes.map((b, i) => (
                  <View key={b.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 52, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: c.line }}>
                    <Text style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink2 }}>{b.service_name}</Text>
                    <Text selectable style={{ fontFamily: fonts.uiBold, fontSize: 15, letterSpacing: 1, color: c.ink, fontVariant: ['tabular-nums'] }}>
                      {b.booking_code}
                    </Text>
                  </View>
                ))}
              </Card>
            </View>
          ) : null}
          {!laid.bookings.length ? <Body muted>Nothing in this plan is booked yet.</Body> : null}
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 4 }}>
            <Icon name="lock" size={15} color={c.ink2} />
            <Text style={{ flex: 1, fontFamily: fonts.ui, fontSize: 13.5, lineHeight: 19, color: c.ink2 }}>{onlyYouLine(data.agent || 'Your agent')}</Text>
          </View>
        </View>
      ) : null}
      {open ? (
        <BottomSheet visible onClose={() => setOpen(null)} edge={false} testID="ticket-sheet">
          <View style={{ gap: 12 }}>
            <Text style={{ fontFamily: fonts.display, fontSize: 23, color: c.ink }}>{titleAt(open, it(open))}</Text>
            <Text style={{ fontFamily: fonts.ui, fontSize: 15, color: c.ink2 }}>{[dayOf(open, it(open)), it(open)?.where ?? '', open.service_name].filter(Boolean).join(' · ')}</Text>
            {holders(open) ? <Text style={{ fontFamily: fonts.uiBold, fontSize: 16, color: c.ink }}>{holders(open)}</Text> : null}
            {open.booking_code ? (
              <Text style={{ fontFamily: fonts.ui, fontSize: 14, color: c.ink2 }}>
                Booking <Text style={{ fontFamily: fonts.uiMedium, letterSpacing: 0.4, color: c.ink2 }}>{open.booking_code}</Text>
              </Text>
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {(open.tickets ?? [])
                .filter((t) => t.content_type === 'image/png')
                .map((t) => (
                  <TicketCode key={t.id} ticketId={t.id} holder={t.holder} size={150} />
                ))}
            </View>
            <PdfTickets b={open} onFail={cantOpen} />
            <Button variant="secondary" icon="clock" label="Add to calendar" onPress={() => calendar(open)} />
          </View>
        </BottomSheet>
      ) : null}
    </Screen>
  )
}
