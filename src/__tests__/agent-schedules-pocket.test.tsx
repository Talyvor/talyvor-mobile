import type { Agent, AgentSchedule } from '@talyvor/bff-client'
import { fireEvent, render, screen, within } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

import { AgentSchedules, schedulesLine } from '../components/agent-schedules'
import { palettes } from '../theme'

const light = palettes.light

// B57.253 — the phone's Scheduled payments (B28.481) in Pocket: the agent page's row says what the agent pays, as the
// reference's Scheduled payments row does ("Research pays nothing on a schedule"); each schedule is Pocket's .li, its mark
// in a .kindico tile and a chevron to its sheet; an empty list is .faint.sm; Stop is Pocket's .btn.danger. Only the
// drawing changes: which change is signed is B28.481's and its tests.

jest.mock('../session', () => ({ useSession: () => ({ client: {}, peg: 1, signedIn: true }) }))
jest.mock('../sound', () => ({ outcome: () => undefined, play: () => undefined }))

const agents: Agent[] = [
  { id: 'agt_research', name: 'Research', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z' },
  { id: 'agt_writer', name: 'Writer', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z' },
]
const weekly = (over: Partial<AgentSchedule> = {}): AgentSchedule => ({
  id: 'sch_1', from_agent_id: 'agt_research', to_agent_id: 'agt_writer', amount_ulxc: 5_000_000, memo: '', every: 'week',
  next_run_at: '2026-12-07T09:00:00Z', active: true, created_at: '2026-11-01T09:00:00Z', ...over,
})
const page = (schedules: AgentSchedule[]) => <AgentSchedules agent={agents[0]} agents={agents} payees={[]} schedules={schedules} signs onChanged={() => undefined} />
const draw = (schedules: AgentSchedule[]) => render(page(schedules))

test('the agent page’s row says what it pays on a schedule, as the reference’s row does', () => {
  expect(schedulesLine(agents[0], null)).toBeNull()
  expect(schedulesLine(agents[0], [])).toBe('Research pays nothing on a schedule')
  // A stopped one, another agent's and a marketplace listing's are not this agent's scheduled payments.
  const others = [weekly({ id: 'sch_stopped', active: false }), weekly({ id: 'sch_other', from_agent_id: 'agt_writer' }), weekly({ id: 'sch_listing', to_listing_id: 'lst_1' })]
  expect(schedulesLine(agents[0], others)).toBe('Research pays nothing on a schedule')
  expect(schedulesLine(agents[0], [...others, weekly()])).toBe('1 scheduled payment')
  expect(schedulesLine(agents[0], [weekly(), weekly({ id: 'sch_2', paused: true })])).toBe('2 scheduled payments')
})

test('each schedule is a .li with its mark in a .kindico tile and a chevron; an empty list is .faint.sm', async () => {
  await draw([weekly({ paused: true })])
  const tile = StyleSheet.flatten(screen.getByTestId('schedule-kind-sch_1').props.style)
  expect(tile).toMatchObject({ width: 38, height: 38, borderRadius: 12, backgroundColor: light.cloud })
  expect(screen.getByTestId('schedule-chev-sch_1')).toBeTruthy()
  expect(screen.getByText('Paused')).toBeTruthy()
  expect(screen.getByText('Each payment is judged by Research’s rules.')).toBeTruthy()

  await screen.rerender(page([]))
  const none = StyleSheet.flatten(screen.getByText('Research pays nothing on a schedule.').props.style)
  expect(none).toMatchObject({ fontSize: 13, color: light.ink3 })
})

test('Stop is Pocket’s .btn.danger: red on danger-50, with no outline', async () => {
  await draw([weekly()])
  await fireEvent.press(screen.getByText('Pays Writer $5.00 every week'))
  const sheet = within(screen.getByTestId('schedule-sheet'))
  const stop = StyleSheet.flatten(sheet.getByRole('button', { name: 'Stop' }).props.style)
  expect(stop).toMatchObject({ backgroundColor: light.danger50 })
  expect(stop.borderWidth ?? 0).toBe(0)
})
