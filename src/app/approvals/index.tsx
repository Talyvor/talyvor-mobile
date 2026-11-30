import { Redirect, useLocalSearchParams } from 'expo-router'

/** B68.14 — Approvals is in Chats: a link to it opens Chats at the top, where what waits for your yes is first, with the
 * key a push named (B57.69) still opened in its sheet. */
export default function ApprovalsLink() {
  const { enrolment } = useLocalSearchParams<{ enrolment?: string }>()
  return <Redirect href={enrolment ? { pathname: '/', params: { enrolment } } : '/'} />
}
