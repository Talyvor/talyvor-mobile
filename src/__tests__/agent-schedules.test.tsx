import type { Agent, AgentSchedule, DeviceAssertion, ScheduleEdit, ScheduleRequest } from '@talyvor/bff-client'
import { BffError } from '@talyvor/bff-client'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'
import { useState } from 'react'

import { AgentSchedules } from '../components/agent-schedules'

// B28.481 — the phone's side of Lens B28.477 (and the web's B28.480): once the workspace has a key, Lens creates a
// schedule, applies an edit that lets it pay more and resumes one only over a signature on the challenge for exactly that
// change. The mocked Lens below refuses each unsigned (403) and changes nothing, as Lens's b28477 real-Postgres tests
// prove it does; signed over its own challenge it applies. Pausing and an edit that only tightens go unsigned.

jest.setTimeout(30_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
const mockSigned: { message: string; reason: string }[] = []
jest.mock('../../modules/talyvor-keys', () => ({
  isAvailable: () => true,
  sign: async (_alias: string, message: string, reason: string) => {
    mockSigned.push({ message, reason })
    return 'sig'
  },
  deleteKey: async () => undefined,
}))

/** The mocked Lens: its schedules, and every challenge it issued with the body it names. */
let lens: { schedules: AgentSchedule[]; challenges: Map<string, string>; calls: string[] }
const forbid = () => new BffError(403, '/api/agents/schedules', 'creating a scheduled payment, letting one pay more or resuming one is signed with your passkey or your phone: sign this change’s challenge')
let n = 0
const issue = (what: string) => {
  const ch = `ch_${++n}`
  lens.challenges.set(ch, what)
  return { challenge: ch, allow_credentials: [] }
}
/** Lens B28.477: in a keyed workspace an assertion is needed, from this phone's key, over a challenge naming exactly this. */
const signedFor = (what: string, a?: DeviceAssertion) => !!a && a.device_id === 'dev_1' && lens.challenges.get(a.challenge) === what
const mockClient = {
  me: async () => ({ workspace_id: 'ws_1' }),
  scheduleChallenge: async (id: string, body: ScheduleRequest) => (lens.calls.push('create-challenge'), issue(`create ${id} ${JSON.stringify(body)}`)),
  schedule: async (id: string, body: ScheduleRequest, a?: DeviceAssertion) => {
    lens.calls.push(a ? 'create signed' : 'create')
    if (!signedFor(`create ${id} ${JSON.stringify(body)}`, a)) throw forbid()
    const sc: AgentSchedule = { id: 'sch_new', from_agent_id: id, to_agent_id: body.to_agent_id, amount_ulxc: body.amount_ulxc, memo: body.memo, every: body.every, next_run_at: '2026-12-07T09:00:00Z', active: true, created_at: '2026-11-30T09:00:00Z' }
    lens.schedules.push(sc)
    return sc
  },
  editScheduleChallenge: async (sid: string, e: ScheduleEdit) => (lens.calls.push('edit-challenge'), issue(`edit ${sid} ${JSON.stringify(e)}`)),
  editSchedule: async (sid: string, e: ScheduleEdit, a?: DeviceAssertion) => {
    lens.calls.push(a ? 'edit signed' : 'edit')
    const sc = lens.schedules.find((s) => s.id === sid)!
    const looser = (e.amount_ulxc ?? 0) > sc.amount_ulxc || (e.to_agent_id !== undefined && e.to_agent_id !== sc.to_agent_id)
    if (looser && !signedFor(`edit ${sid} ${JSON.stringify(e)}`, a)) throw forbid()
    Object.assign(sc, e)
    return sc
  },
  resumeScheduleChallenge: async (sid: string) => (lens.calls.push('resume-challenge'), issue(`resume ${sid}`)),
  resumeSchedule: async (sid: string, a?: DeviceAssertion) => {
    lens.calls.push(a ? 'resume signed' : 'resume')
    if (!signedFor(`resume ${sid}`, a)) throw forbid()
    const sc = lens.schedules.find((s) => s.id === sid)!
    sc.paused = false
    return sc
  },
  pauseSchedule: async (sid: string) => {
    lens.calls.push('pause')
    const sc = lens.schedules.find((s) => s.id === sid)!
    sc.paused = true
    return sc
  },
  stopSchedule: async (sid: string) => {
    lens.calls.push('stop')
    lens.schedules.find((s) => s.id === sid)!.active = false
    return { active: false }
  },
}
jest.mock('../session', () => ({ useSession: () => ({ client: mockClient, peg: 1, signedIn: true }) }))
jest.mock('../sound', () => ({ outcome: () => undefined, play: () => undefined }))

const agents: Agent[] = [
  { id: 'agt_research', name: 'Research', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z' },
  { id: 'agt_writer', name: 'Writer', balance_ulxc: 0, spent_ulxc: 0, created_at: '2026-09-14T09:00:00Z' },
]
const weekly = (over: Partial<AgentSchedule> = {}): AgentSchedule => ({
  id: 'sch_1', from_agent_id: 'agt_research', to_agent_id: 'agt_writer', amount_ulxc: 5_000_000, memo: '', every: 'week',
  next_run_at: '2026-12-07T09:00:00Z', active: true, created_at: '2026-11-01T09:00:00Z', ...over,
})

/** The agent's schedules screen, read again from the mocked Lens after each change, as its route does. */
function Harness({ signs }: { signs: boolean }) {
  const [list, setList] = useState(() => lens.schedules.map((sc) => ({ ...sc })))
  return <AgentSchedules agent={agents[0]} agents={agents} payees={[]} schedules={list} signs={signs} onChanged={() => setList(lens.schedules.map((sc) => ({ ...sc })))} />
}

async function draw(signs: boolean, schedules: AgentSchedule[] = []) {
  lens = { schedules, challenges: new Map(), calls: [] }
  n = 0
  mockSigned.length = 0
  mockStore.clear()
  if (signs) {
    mockStore.set('talyvor.device-key', 'dev_1')
    mockStore.set('talyvor.device-workspace', 'ws_1')
  }
  await render(<Harness signs={signs} />)
}

test('setting one up is signed with this phone’s key over the challenge for exactly that schedule', async () => {
  await draw(true)
  expect(screen.getByText('Research pays nothing on a schedule.')).toBeTruthy()
  await fireEvent.press(screen.getByText('Set up a scheduled payment'))
  const sheet = within(screen.getByTestId('schedule-new'))
  await fireEvent.changeText(sheet.getByLabelText('Scheduled amount in dollars for Research'), '12.50')
  await fireEvent.changeText(sheet.getByLabelText('Memo for Research’s scheduled payment'), 'Drafts')
  await fireEvent.press(sheet.getByText('Schedule with Face ID'))
  await waitFor(() => expect(lens.schedules).toHaveLength(1))
  expect(lens.calls).toEqual(['create-challenge', 'create signed'])
  expect(lens.schedules[0]).toMatchObject({ from_agent_id: 'agt_research', to_agent_id: 'agt_writer', amount_ulxc: 12_500_000, every: 'week', memo: 'Drafts' })
  expect(mockSigned).toEqual([{ message: 'talyvor-device-v1:ch_1', reason: 'Research pays Writer $12.50 every week' }])
  await waitFor(() => expect(screen.getByText('Pays Writer $12.50 every week')).toBeTruthy())
})

test('an edit that lets it pay more is signed; one that pays less goes at once', async () => {
  await draw(true, [weekly()])
  await fireEvent.press(screen.getByText('Pays Writer $5.00 every week'))
  await fireEvent.press(within(screen.getByTestId('schedule-sheet')).getByText('Edit'))
  await fireEvent.changeText(screen.getByLabelText('Amount in dollars'), '9')
  await fireEvent.press(screen.getByText('Save with Face ID'))
  await waitFor(() => expect(lens.schedules[0].amount_ulxc).toBe(9_000_000))
  expect(lens.calls).toEqual(['edit-challenge', 'edit signed'])
  expect(mockSigned.map((s) => s.message)).toEqual(['talyvor-device-v1:ch_1'])

  lens.calls = []
  await waitFor(() => expect(screen.getByText('Pays Writer $9.00 every week')).toBeTruthy())
  await fireEvent.press(screen.getByText('Pays Writer $9.00 every week'))
  await fireEvent.press(within(screen.getByTestId('schedule-sheet')).getByText('Edit'))
  await fireEvent.changeText(screen.getByLabelText('Amount in dollars'), '3')
  await fireEvent.press(screen.getByText('Save with Face ID'))
  await waitFor(() => expect(lens.schedules[0].amount_ulxc).toBe(3_000_000))
  expect(lens.calls).toEqual(['edit'])
  expect(mockSigned).toHaveLength(1)
})

test('resuming a paused one is signed; pausing is not', async () => {
  await draw(true, [weekly({ paused: true })])
  await fireEvent.press(screen.getByText('Pays Writer $5.00 every week'))
  await fireEvent.press(screen.getByText('Resume with Face ID'))
  await waitFor(() => expect(lens.schedules[0].paused).toBe(false))
  expect(lens.calls).toEqual(['resume-challenge', 'resume signed'])
  expect(mockSigned).toEqual([{ message: 'talyvor-device-v1:ch_1', reason: 'Resume this scheduled payment: Pays Writer $5.00 every week' }])

  lens.calls = []
  await waitFor(() => expect(screen.queryByText('Paused')).toBeNull())
  await fireEvent.press(screen.getByText('Pays Writer $5.00 every week'))
  await fireEvent.press(within(screen.getByTestId('schedule-sheet')).getByText('Pause'))
  await waitFor(() => expect(lens.schedules[0].paused).toBe(true))
  expect(lens.calls).toEqual(['pause'])
  expect(mockSigned).toHaveLength(1)
})

test('with approving off on this phone, a keyed workspace refuses it and the sheet says where to sign; nothing is created', async () => {
  await draw(false)
  await fireEvent.press(screen.getByText('Set up a scheduled payment'))
  const sheet = within(screen.getByTestId('schedule-new'))
  await fireEvent.changeText(sheet.getByLabelText('Scheduled amount in dollars for Research'), '12.50')
  await fireEvent.press(sheet.getByText('Schedule'))
  await waitFor(() =>
    expect(sheet.getByText('Sign this change on the web with your passkey, or turn on Approve with Face ID on this phone. Nothing changed.')).toBeTruthy(),
  )
  expect(lens.calls).toEqual(['create'])
  expect(lens.schedules).toEqual([])
  expect(mockSigned).toEqual([])
})
