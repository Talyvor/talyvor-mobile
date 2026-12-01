import { BffError } from '@talyvor/bff-client'
import { useLocalSearchParams } from 'expo-router'
import { useCallback } from 'react'

import { roomPayouts, RoomView } from '@/components/room-screen'
import { Body, LoadState, Screen, useLoad } from '@/components/ui'
import { useSession } from '@/session'

// B68.19 — a Room, opened from its row in Chats: read-only, with no messages (see room-screen.tsx).

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { client, peg } = useSession()

  const load = useCallback(async () => {
    const gone = (err: unknown) => {
      if (err instanceof BffError && (err.status === 404 || err.status === 403)) return null
      throw err
    }
    const [room, tasks, payouts, held] = await Promise.all([
      client.room(id).catch(gone),
      // A 404 is Lens's word that the Room has no tasks board for this workspace.
      client.roomTasks(id).catch((err) => gone(err) ?? []),
      client.earningsPayouts().catch(() => []),
      // What its wallet holds, as the chat list words it (Lens B68.5).
      client.chats().then((rows) => rows.find((r) => r.kind === 'room' && r.id === id)?.held ?? null, () => null),
    ])
    return room && room.me ? { room, tasks, payouts: roomPayouts(payouts, id), held } : 'gone'
  }, [client, id])
  const { data, error, loading, reload } = useLoad(load)
  const loaded = data && data !== 'gone' ? data : null

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <LoadState loading={loading && !data} error={error} />
      {data === 'gone' ? <Body muted>You are not in this room.</Body> : null}
      {loaded ? <RoomView room={loaded.room} tasks={loaded.tasks} payouts={loaded.payouts} held={loaded.held} peg={peg} /> : null}
    </Screen>
  )
}
