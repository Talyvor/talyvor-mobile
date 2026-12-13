import { fireEvent, render, screen, within } from '@testing-library/react-native'

import NewGroupScreen from '../app/groups/new'
import { ChatListRow } from '../components/chat-list'
import { GroupHeader, GroupThread } from '../components/group-thread'
import type { GroupView } from '../group-chat'

// B57.272 — groups on the phone in Pocket (CHAT-DESIGN.md section 8, screen 6; chat.js logBody and chat2.css): a person's
// name sits inside their bubble (.bub .by), first name only; an agent's face sits beside its bubble, its name and label
// inside (.gag); mine carries the two ticks; the group's picture wears its agent's face as a badge (avTxt), in the header
// and on its row; New group's contacts are rows of the person picker, each with a check.

jest.mock('expo-router', () => ({ router: { back: () => undefined, canGoBack: () => true, replace: () => undefined, push: () => undefined } }))
jest.mock('expo-audio', () => ({ createAudioPlayer: () => ({ play: () => undefined, remove: () => undefined }) }))
const mockClient = { capabilities: async () => ({ capabilities: [] }), chatContacts: async () => ({ contacts: [{ id: 'cp_dana', name: 'Dana Reyes', handle: 'dana', identity_checked: true }], asked_me: [], asked: [], blocked: [] }) }
jest.mock('../session', () => ({ useSession: () => ({ client: mockClient, peg: 0.1, signedIn: true }) }))
jest.mock('../person-chat', () => ({ ...jest.requireActual('../person-chat'), chatsOnThisPhone: () => true, chatDeviceOn: async () => true }))

const b64 = (s: string) => Buffer.from(s).toString('base64url')
const juno = { id: 'agt_juno', name: 'Juno', label: 'AI agent', owner: 'cp_alice', owner_name: 'Alice Moreau' }

function lisbon(): GroupView {
  const agent = b64(JSON.stringify({ label: 'AI agent', agent: 'agt_juno', name: 'Juno', owner: 'cp_alice', owner_name: 'Alice Moreau' }))
  const at = new Date().toISOString()
  return {
    group: 'g1',
    name: 'Lisbon trip',
    people: [{ person: 'cp_alice', role: 'admin', since: '' }, { person: 'cp_bob', role: 'member', you: true, since: '' }, { agent: juno, role: 'member', since: '' }],
    you: { person: 'cp_bob', role: 'member', you: true, since: '' },
    who: { [b64('alice-phone')]: { person: 'cp_alice' }, [agent]: { agent: juno } },
    names: { cp_alice: 'Alice Moreau', [b64('alice-phone')]: 'Alice Moreau' },
    unread: 0,
    lines: [
      { key: 's1', at, from: 'them', by: b64('alice-phone'), said: { t: 'text', words: 'Who is booking the flat?' } },
      { key: 's2', at, from: 'me', said: { t: 'text', words: 'Juno, find us a flat.' } },
      { key: 's3', at, from: 'them', by: agent, said: { t: 'text', words: 'Lisbon Stay, 3 nights, €412.00.' } },
    ],
  } as GroupView
}

test('a person’s first name is inside their bubble, an agent’s face beside its bubble with its name and label inside, and mine carries the ticks', async () => {
  await render(<GroupThread g={lisbon()} />)
  const person = screen.getByTestId('gchat-bubble-person')
  expect(within(person).getByTestId('gchat-bubble-body')).toHaveTextContent(/^Alice\s*Who is booking the flat\?/)
  expect(within(person).queryByText('Alice Moreau')).toBeNull()

  const agent = screen.getByTestId('gchat-bubble-agent')
  const body = within(agent).getByTestId('gchat-bubble-body')
  expect(body).toHaveTextContent(/^Juno\s*AI agent\s*Lisbon Stay/)
  expect(within(body).queryByLabelText('Juno agent')).toBeNull()
  expect(within(agent).getByLabelText('Juno agent')).toBeTruthy()

  expect(within(screen.getByTestId('gchat-bubble-mine')).getByLabelText('Sent')).toBeTruthy()
})

test('the group’s picture wears its agent’s face, in the header and on its row in Chats', async () => {
  await render(<GroupHeader name="Lisbon trip" who="Alice, you and Juno" agent={juno} />)
  expect(within(screen.getByTestId('gchat-picture')).getByLabelText('Juno agent')).toBeTruthy()

  await render(<ChatListRow first row={{ kind: 'group', id: 'g1', name: 'Lisbon trip', preview: 'Luca: Juno found a flat', icon: null, at: null, waiting: 0, unread: 1, agent: { id: 'agt_juno', name: 'Juno' } }} />)
  expect(within(screen.getByTestId('chat-group-picture')).getByLabelText('Juno agent')).toBeTruthy()
})

test('New group’s contacts are the person picker’s rows, each a check that a press turns on', async () => {
  await render(<NewGroupScreen />)
  const dana = await screen.findByRole('checkbox', { name: 'Dana Reyes, Identity checked' })
  expect(dana).not.toBeChecked()
  await fireEvent.press(dana)
  expect(screen.getByRole('checkbox', { name: 'Dana Reyes, Identity checked' })).toBeChecked()
  expect(screen.getByRole('button', { name: 'Make the group with 1' })).toBeTruthy()
})
