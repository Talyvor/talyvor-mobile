import { fireEvent, renderRouter, screen, within } from 'expo-router/testing-library'

import type { Line } from '../person-chat'

// B68.30 — screen 4 on the phone: a person's chat opened by their Lens id draws their initials, name and "Identity
// checked" from their contacts, the first line with its lock, what each said, the line for a new device of theirs, and
// sends what is typed through the phone's encryption (person-chat.ts, tested on its own in person-chat.test.tsx).

jest.setTimeout(60_000)

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockStore.set(k, v),
  deleteItemAsync: async (k: string) => void mockStore.delete(k),
}))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: async () => undefined,
  useAudioRecorder: () => ({}),
  createAudioPlayer: () => ({ play: () => undefined, remove: () => undefined }),
}))
jest.mock('../config', () => ({ config: { bffUrl: 'https://bff.test' } }))

const yesterday = new Date(Date.now() - 86_400_000).toISOString()
const mockLines: Line[] = [
  { key: 's2', at: yesterday, from: 'them', said: { t: 'text', words: 'Dinner came to $240.00. Can you send me your half?' } },
  { key: 'd1', at: yesterday, from: 'talyvor', said: { t: 'device', added: 1 } },
  { key: 's4', at: yesterday, from: 'them', said: { t: 'voice', media: { id: 'cmed_1', token: 't', key: 'A'.repeat(43), bytes: 900 }, ms: 14_000 } },
]
const mockSent: string[] = []
jest.mock('../person-chat', () => ({
  ...jest.requireActual('../person-chat'),
  chatsOnThisPhone: () => true,
  chatDeviceOn: async () => true,
  openPersonChat: async () => ({ lines: mockLines, unread: 1 }),
  markPersonChatRead: async () => undefined,
  sendWords: async (_: unknown, person: string, words: string) => {
    mockSent.push(`${person}: ${words}`)
    return { key: 's3', at: new Date().toISOString(), from: 'me', said: { t: 'text', words } }
  },
}))

beforeEach(() => {
  mockStore.clear()
  mockStore.set('talyvor.session', JSON.stringify({ token: 'session-1', expires_at: '2099-01-01T00:00:00Z' }))
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const [path] = url.replace('https://bff.test', '').split('?')
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
    switch (`${init.method ?? 'GET'} ${path}`) {
      case 'GET /auth/me':
        return json({ workspace_id: 'ws_1' })
      case 'GET /api/chat/contacts':
        return json({ contacts: [{ id: 'cp_dana', name: 'Dana Reyes', handle: 'dana', identity_checked: true }], asked_me: [], asked: [], blocked: [] })
    }
    return json({ error: 'no' }, 404)
  }) as unknown as typeof fetch
})

test('a person’s chat: their name and identity check, the lock line, what they said, a new device, and sending', async () => {
  await renderRouter('./src/app', { initialUrl: '/people/cp_dana' })
  expect(await screen.findByText('Dana Reyes')).toBeTruthy()
  expect(await screen.findByTestId('pchat-checked')).toBeTruthy()
  expect(screen.getByText('DR')).toBeTruthy()
  expect(within(await screen.findByTestId('pchat-first-line')).getByText('Messages and calls with Dana are end-to-end encrypted. Talyvor can’t read them. Payments are never hidden.')).toBeTruthy()
  expect(within(screen.getAllByTestId('pchat-bubble-theirs')[0]!).getByText('Dinner came to $240.00. Can you send me your half?')).toBeTruthy()
  expect(within(screen.getByTestId('pchat-device-line')).getByText('Dana added a new device. Your messages here reach it too.')).toBeTruthy()

  // An empty box offers the voice note; words turn it into Send.
  expect(screen.getByRole('button', { name: 'Voice note' })).toBeTruthy()
  await fireEvent.changeText(screen.getByLabelText('Message Dana'), 'Sent you my half')
  await fireEvent.press(await screen.findByRole('button', { name: 'Send' }))
  expect(mockSent).toEqual(['cp_dana: Sent you my half'])
  expect(within(await screen.findByTestId('pchat-bubble-mine')).getByText('Sent you my half')).toBeTruthy()

  // Add offers a photo, the camera and a file.
  await fireEvent.press(screen.getByRole('button', { name: 'Add a photo, a file or the camera' }))
  const sheet = within(await screen.findByTestId('pchat-add'))
  for (const name of ['Choose a photo', 'Take a photo', 'Choose a file']) expect(sheet.getByRole('button', { name })).toBeTruthy()
})

test('B57.259 — drawn as Pocket draws it: the voice note’s wave with its length and time on one line, the device line as a pill with its key, and Sent beside the time of mine', async () => {
  await renderRouter('./src/app', { initialUrl: '/people/cp_dana' })
  const voice = within(await screen.findByTestId('pchat-voice'))
  expect(voice.getAllByTestId('pchat-wave-bar', { includeHiddenElements: true })).toHaveLength(18)
  expect(voice.getByText('0:14')).toBeTruthy()
  expect(voice.getByTestId('pchat-voice-time')).toBeTruthy()
  expect(within(screen.getByTestId('pchat-device-line')).getByTestId('pchat-device-pill')).toBeTruthy()

  await fireEvent.changeText(screen.getByLabelText('Message Dana'), 'On my way')
  await fireEvent.press(await screen.findByRole('button', { name: 'Send' }))
  expect(within(await screen.findByTestId('pchat-bubble-mine')).getByLabelText('Sent')).toBeTruthy()
})

test('an id that is not a contact gets no name from the address and no chat', async () => {
  await renderRouter('./src/app', { initialUrl: '/people/cp_eve?name=Dana%20Reyes&checked=1' })
  expect(await screen.findByText('You can chat with your contacts on Talyvor. This person is not one of them.')).toBeTruthy()
  expect(screen.queryByText('Dana Reyes')).toBeNull()
  expect(screen.queryByTestId('pchat-checked')).toBeNull()
  expect(screen.queryByLabelText('Message Chat')).toBeNull()
})
