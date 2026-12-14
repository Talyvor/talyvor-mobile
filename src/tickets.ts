import { BffError, type BffClient, type PlanBooking, type PlanItem } from '@talyvor/bff-client'
import { createEventInCalendarAsync, requestCalendarPermissionsAsync } from 'expo-calendar/legacy'
import { Platform } from 'react-native'

import { clockAt } from './plan-services'
import { type KeptTickets, keepTicketFile, keepTickets, keptTickets, ticketFileKept } from './ticket-store'

// B69.35 — screen 18 on the phone, "Tickets" (talyvor-chat CHAT-DESIGN.md section 10, the web's suite B69.33): a booked
// plan's tickets and booking codes, the next on top, the rest by day, then "Booking codes". Lens gives them only to the
// owner signed in (B69.8). Each read is kept sealed on the phone (ticket-store.ts), so with no signal the screen opens
// what was kept. "Add to calendar" opens the phone's own calendar sheet with the booking's name, time and place, never a
// code or a traveller. No Wallet button until wallet passes are on (Lens B69.18).

/** The line under the next ticket (CHAT-DESIGN.md section 10, word for word). */
export const KEPT_LINE = 'Kept on this phone. They open without signal.'

/** The line under every tickets screen, the agent's name in it (as the web's onlyYouLine). */
export const onlyYouLine = (agent: string) => `Only you see these. ${agent} knows a ticket exists, never its code. They are never on a shared page.`

/** B57.290 — a booking code's face, as the reference's .mono (ui-monospace): the phone's own fixed-width face. */
export const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, monospace' })

/** The ticket files the phone keeps and opens: the ticket's code as a picture, and a PDF. A wallet pass waits for B69.18. */
export const KEPT_TYPES = new Set(['image/png', 'application/pdf'])

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** When a booked item starts: its from, else its day, else when it was booked. */
export function startsAt(b: PlanBooking, it?: PlanItem): string {
  return it?.from ?? (it?.day ? `${it.day}T12:00:00` : b.booked_at)
}

/** "Fri 11 Dec" for a booked item's day. */
export function dayOf(b: PlanBooking, it?: PlanItem): string {
  const d = new Date(it?.day ? `${it.day}T12:00:00` : startsAt(b, it))
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** "Maya and Dana": whose tickets they are. */
export function holders(b: PlanBooking): string {
  const names = [...new Set((b.tickets ?? []).map((t) => t.holder).filter(Boolean))]
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export const ticketsCount = (n: number) => `${n} ticket${n === 1 ? '' : 's'}`

/** A booking's title with its time: "London to Paris, 07:40". */
export const titleAt = (b: PlanBooking, it?: PlanItem) => (it?.from ? `${b.title}, ${clockAt(it.from)}` : b.title)

/** B57.290 — whether a booking's code is a code ("HT-4K7Q2"), drawn in the fixed-width face, or a name the place keeps
 * it under ("Under Lind"), drawn in words, as the reference draws both. */
export const isCode = (code: string) => !/\s/.test(code.trim())

/**
 * B57.290 — a day's row as the reference draws it (chat4.js ticketsBody): the booking with its time, and one line of
 * who, where and what is kept ("Maya and Dana · Gate B14 · Seat 14A · 2 tickets"). A stay keeps its name and says
 * "Check-in from 15:00". A booking with no ticket file names its booking code, as the stay's row does there.
 */
export function ticketRow(b: PlanBooking, it?: PlanItem): { title: string; line: string } {
  const n = (b.tickets ?? []).length
  const code = b.booking_code
  const kept = n ? ticketsCount(n) : !code ? '' : isCode(code) ? `booking ${code}` : `${code.charAt(0).toLowerCase()}${code.slice(1)}`
  if (b.kind === 'stays') {
    const line = [it?.from ? `Check-in from ${clockAt(it.from)}` : '', holders(b), kept].filter(Boolean).join(' · ')
    return { title: b.title, line: line || b.service_name }
  }
  return { title: titleAt(b, it), line: [holders(b), it?.where ?? '', kept].filter(Boolean).join(' · ') || b.service_name }
}

/** The tickets as the screen lays them out: in time order, the next one still to come, and the rest by day. */
export function ticketsLaidOut(kept: Pick<KeptTickets, 'items' | 'bookings'>, now = new Date()) {
  const items = new Map(kept.items.map((i) => [i.id, i]))
  const when = (b: PlanBooking) => new Date(startsAt(b, items.get(b.item_id))).getTime()
  const bookings = [...kept.bookings].sort((a, b) => when(a) - when(b))
  const next = bookings.find((b) => when(b) >= now.getTime()) ?? null
  const days = new Map<string, PlanBooking[]>()
  for (const b of bookings) {
    const d = dayOf(b, items.get(b.item_id))
    days.set(d, [...(days.get(d) ?? []), b])
  }
  return { items, bookings, next, days: [...days.entries()], codes: bookings.filter((b, i) => b.booking_code && bookings.findIndex((o) => o.service_name === b.service_name && o.booking_code === b.booking_code) === i) }
}

/** Whether a read failed for want of signal, not because Lens refused it. */
const offline = (err: unknown) => !(err instanceof BffError) || err.status >= 500

/**
 * A plan's tickets: read from Lens and kept sealed on the phone with every ticket file, or, with no signal, what was kept.
 * Lens's refusal (a role that may not see them, a plan that is not the owner's) is passed on, never answered from the
 * phone. `fresh` is false when what is shown was kept before.
 */
export async function loadTickets(client: BffClient, planId: string): Promise<KeptTickets & { fresh: boolean }> {
  let kept: KeptTickets
  try {
    const [plans, bookings, book] = await Promise.all([client.plans(), client.planBookings(planId), client.book().catch(() => null)])
    const plan = plans.find((p) => p.id === planId)
    kept = {
      plan_id: planId,
      title: plan?.title ?? '',
      agent: book?.agents?.find((a) => a.id === plan?.agent_id)?.name ?? '',
      items: (plan?.items ?? []).filter((i) => i.state === 'booked'),
      bookings,
      kept_at: new Date().toISOString(),
    }
  } catch (err) {
    if (!offline(err)) throw err
    const before = await keptTickets(planId)
    if (!before) throw err
    return { ...before, fresh: false }
  }
  for (const b of kept.bookings)
    for (const t of b.tickets ?? []) {
      if (!KEPT_TYPES.has(t.content_type) || ticketFileKept(t.id)) continue
      const file = await client.ticketFile(planId, b.id, t.id).catch(() => null)
      if (file && KEPT_TYPES.has(file.type)) await keepTicketFile(t.id, file.bytes).catch(() => undefined)
    }
  // Keeping is for the next time without signal: a phone that could not keep them still shows them now.
  await keepTickets(kept).catch(() => undefined)
  return { ...kept, fresh: true }
}

/** The calendar sheet's event for a booking: its name, time and place. Never a code or a traveller. */
export function calendarEvent(b: PlanBooking, it?: PlanItem) {
  if (it?.from) {
    const start = new Date(it.from)
    return { title: b.title, startDate: start, endDate: it.to ? new Date(it.to) : new Date(start.getTime() + 60 * 60_000), location: it.where || undefined }
  }
  const day = new Date(startsAt(b, it))
  day.setHours(0, 0, 0, 0)
  return { title: b.title, startDate: day, endDate: day, allDay: true, location: it?.where || undefined }
}

/** Opens the phone's own calendar sheet for a booking. Before iOS 17 the sheet needs leave to add to the calendar. */
export async function addToCalendar(b: PlanBooking, it?: PlanItem): Promise<void> {
  const event = calendarEvent(b, it)
  try {
    await createEventInCalendarAsync(event)
  } catch {
    if (!(await requestCalendarPermissionsAsync()).granted) throw new Error('calendar: not allowed')
    await createEventInCalendarAsync(event)
  }
}
