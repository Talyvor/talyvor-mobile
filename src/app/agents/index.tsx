import { Redirect } from 'expo-router'

/** B68.14 — Agents is in Chats: a link to it opens Chats with the Agents filter. */
export default function AgentsLink() {
  return <Redirect href={{ pathname: '/', params: { filter: 'agents' } }} />
}
