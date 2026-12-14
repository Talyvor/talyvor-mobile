import { type ChatGroupAgent, type ChatGroupEvent, createBffClient } from '@talyvor/bff-client'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'

import { AgentAsk, AgentHead } from '../components/group-agent-ask'
import { memberWords } from '../group-chat'

// B68.104 — a group's admin approves an agent on the phone and picks who may ask it (Lens B68.102, as the web does in
// suite B68.103). The BFF is played by fetch: what reaches it is checked byte for byte, from this phone's chat device.

jest.mock('expo-audio', () => ({ createAudioPlayer: () => ({ play: () => undefined, remove: () => undefined }) }))
jest.mock('../chat-device', () => ({ thisChatDevice: async () => 'cdev_1' }))

let sent: { method: string; url: string; body: unknown }[] = []
const client = createBffClient('https://bff.test', () => 'session-1', (async (url: string, init: RequestInit = {}) => {
  sent.push({ method: init.method ?? 'GET', url, body: init.body ? JSON.parse(String(init.body)) : undefined })
  const who = init.body ? (JSON.parse(String(init.body)) as { who_may_ask: string }).who_may_ask : ''
  return new Response(JSON.stringify({ agent_id: 'ag_nova', who_may_ask: who }), { status: 200 })
}) as unknown as typeof fetch)

const nova = (who?: ChatGroupAgent['who_may_ask']): ChatGroupAgent => ({ id: 'ag_nova', name: 'Nova', label: 'AI agent', owner: 'cp_dana', owner_name: 'Dana', ...(who ? { who_may_ask: who } : {}) })

beforeEach(() => {
  sent = []
})

test('a member sees “Waiting for an admin” and no Approve, and can change nothing', async () => {
  await render(<AgentAsk client={client} group="g_trip" agent={nova()} owner="Dana" admin={false} onChanged={() => undefined} />)
  expect(screen.getByTestId('gchat-agent-ask')).toHaveTextContent('Waiting for an admin')
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
  expect(sent).toEqual([])
})

test('an admin approves an agent for its owner only: exactly that choice reaches the BFF from this phone’s chat device', async () => {
  const changed = jest.fn()
  await render(<AgentAsk client={client} group="g_trip" agent={nova()} owner="Dana" admin onChanged={changed} />)
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Only Dana can ask it' }))
  expect(sent).toEqual([])
  await fireEvent.press(screen.getByRole('button', { name: 'Approve' }))
  await waitFor(() => expect(changed).toHaveBeenCalled())
  expect(sent).toEqual([{ method: 'PUT', url: 'https://bff.test/api/chat/groups/g_trip/agents/ag_nova', body: { device_id: 'cdev_1', who_may_ask: 'owner' } }])
})

test('an admin changes an approved agent to everyone from its row at once', async () => {
  await render(<AgentAsk client={client} group="g_trip" agent={nova('owner')} owner="Dana" admin onChanged={() => undefined} />)
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  expect(screen.getByRole('checkbox', { name: 'Only Dana can ask it' })).toBeChecked()
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Everyone here can ask it' }))
  await waitFor(() => expect(sent.map((r) => r.body)).toEqual([{ device_id: 'cdev_1', who_may_ask: 'everyone' }]))
})

test('the group reads each admin’s choice as a centred line', () => {
  const event = (kind: ChatGroupEvent['kind']): ChatGroupEvent => ({ id: 1, seq: 1, kind, by: 'cp_ada', person: null, agent: nova(), at: '' })
  const names = { cp_ada: 'Ada' }
  expect(memberWords(event('agent_ask_everyone'), names)).toBe('Ada let everyone here ask Nova')
  expect(memberWords(event('agent_ask_owner'), names)).toBe('Ada let only Dana ask Nova')
  expect(memberWords(event('agent_ask_owner'), names, 'cp_dana')).toBe('Ada let only you ask Nova')
  expect(memberWords(event('agent_ask_pending'), names)).toBe('Ada set Nova back to waiting for an admin')
})

// B57.289 — in Pocket: the two choices are rows of their own, as the agent card's rows (acard) are, each with its own
// mark, not the agent's face twice; and the agent's sheet opens with the agent card's hero.
test('the choices wear their own marks, everyone and only its owner, not the agent’s face', async () => {
  await render(<AgentAsk client={client} group="g_trip" agent={nova()} owner="Dana" admin onChanged={() => undefined} />)
  const card = screen.getByTestId('gchat-agent-ask-card')
  expect(within(card).getByRole('checkbox', { name: 'Everyone here can ask it' })).toContainElement(within(card).getByTestId('icon-users', { includeHiddenElements: true }))
  expect(within(card).getByRole('checkbox', { name: 'Only Dana can ask it' })).toContainElement(within(card).getByTestId('icon-user', { includeHiddenElements: true }))
  expect(within(card).queryAllByTestId(/^face-/, { includeHiddenElements: true })).toHaveLength(0)
})

test('the agent’s sheet opens with its face, its name, the AI agent label and whose agent it is', async () => {
  await render(<AgentHead agent={nova()} line="Dana’s agent" />)
  const head = screen.getByTestId('gchat-agent-head')
  expect(within(head).getAllByTestId(/^face-/, { includeHiddenElements: true }).length).toBeGreaterThan(0)
  expect(within(head).getByRole('header')).toHaveTextContent('Nova')
  expect(within(head).getByTestId('chat-label-agent')).toHaveTextContent('AI agent')
  expect(head).toHaveTextContent(/Dana’s agent$/)
})
