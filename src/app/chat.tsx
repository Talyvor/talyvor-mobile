import { Redirect } from 'expo-router'

import { useAreas } from '@/areas'
import { useSession } from '@/session'

/** B68.14 — the AI chat, opened from You, no longer a tab. B59.3: only for a workspace that has the area; a link to it
 * opens Chats. Its screen, and the microphone module with it, is read only once the area is there. */
export default function ChatScreen() {
  const { client } = useSession()
  const areas = useAreas(client)
  if (!areas) return null
  if (!areas.has('chat')) return <Redirect href="/" />
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- read late, so a workspace without Chat never loads it
  const { AskTalyvor } = require('@/components/ask-talyvor') as typeof import('@/components/ask-talyvor')
  return <AskTalyvor />
}
