import { BffError, type ThreadMessage, type ThreadQuestions } from '@talyvor/bff-client'
import { useRef, useState } from 'react'
import { Text, View } from 'react-native'

import { useSession } from '../session'
import { fonts, useTheme } from '../theme'
import { Icon } from './icon'
import { Press } from './press'
import { failed } from './thread-services'

// B69.46 — the agent's questions to its owner on the phone (CHAT-DESIGN.md section 9, screen 12, "Three questions"; Lens
// B69.44), as the web's B69.45: a glass block, the agent's, up to 330 wide, each question its label and its answers as
// pills. A tap answers that question once, through the app server, and the answer reaches the agent as its owner's message.
// Afterwards the block stays as a record: the chosen answer an ink pill with a tick, the others outlined. No money moves.
// B57.285 — in Pocket (prototype src/chat3.css .qs, .qrow, .qans): the tick is the reference's ringed tick at 16, and
// labels and pills are 650, Pocket's semibold.

/** The answers chosen so far: Lens's record, or the answer this phone just gave before the thread is read again. */
export function chosenAnswers(asked: ThreadQuestions, kept: Record<string, number>): (number | null)[] {
  return asked.questions.map((q) => q.chosen ?? kept[q.id] ?? null)
}

export const ANSWERED_ALREADY = 'This question was answered already.'

export function QuestionsBlock({
  asked,
  agentId,
  onAnswered = () => undefined,
  onChanged = () => undefined,
}: {
  asked: ThreadQuestions
  agentId: string
  /** the owner's message that carried the answer, so the chat can wait for the agent's reply */
  onAnswered?: (message: ThreadMessage) => void
  /** read the thread again: someone else answered first */
  onChanged?: () => void
}) {
  const { client } = useSession()
  const { c } = useTheme()
  const going = useRef(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const [kept, setKept] = useState<Record<string, number>>({})
  const chosen = chosenAnswers(asked, kept)
  const answer = async (question: string, n: number) => {
    if (going.current) return
    going.current = true
    setBusy(true)
    setSaid('')
    try {
      const out = await client.answerQuestion(agentId, question, n)
      setKept((k) => ({ ...k, [question]: n }))
      if (out.message?.id) onAnswered(out.message)
    } catch (err) {
      setSaid(err instanceof BffError && err.status === 409 ? ANSWERED_ALREADY : failed(err))
      if (err instanceof BffError && err.status === 409) onChanged()
    } finally {
      going.current = false
      setBusy(false)
    }
  }
  const pill = { flexDirection: 'row', alignItems: 'center', gap: 5, height: 34, paddingHorizontal: 13, borderRadius: 17 } as const
  return (
    <View
      testID="thread-questions"
      style={{ alignSelf: 'flex-start', width: 330, maxWidth: '100%', gap: 9, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 20, backgroundColor: c.card, boxShadow: `inset 0 0 0 1px ${c.frostLine === 'transparent' ? c.hairline : c.frostLine}` }}>
      {asked.questions.map((q, i) => {
        const pick = chosen[i]
        return (
          <View key={q.id} testID={pick === null ? 'thread-question' : 'thread-question-answered'} accessibilityLabel={q.label} style={{ gap: 5 }}>
            <Text style={{ fontFamily: fonts.uiMedium, fontSize: 12, color: c.ink2 }}>{q.label}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {q.answers.map((a, n) =>
                pick === null ? (
                  <Press
                    key={n}
                    kind="round"
                    testID="question-answer"
                    accessibilityRole="button"
                    accessibilityLabel={`${q.label}: ${a}`}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => void answer(q.id, n)}
                    radius={17}
                    style={{ ...pill, boxShadow: `inset 0 0 0 1px ${c.line}`, opacity: busy ? 0.5 : 1 }}>
                    <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: c.ink2 }}>{a}</Text>
                  </Press>
                ) : n === pick ? (
                  <View key={n} testID="question-chosen" accessibilityLabel={`${a}, your answer`} style={{ ...pill, backgroundColor: c.ink }}>
                    <Icon name="approvals" size={16} color={c.page} />
                    <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: c.page }}>{a}</Text>
                  </View>
                ) : (
                  <View key={n} testID="question-not-chosen" style={{ ...pill, boxShadow: `inset 0 0 0 1px ${c.line}` }}>
                    <Text style={{ fontFamily: fonts.uiMedium, fontSize: 14, color: c.ink2 }}>{a}</Text>
                  </View>
                ),
              )}
            </View>
          </View>
        )
      })}
      {said ? (
        <Text accessibilityRole="alert" style={{ fontFamily: fonts.ui, fontSize: 12.5, color: c.ink }}>
          {said}
        </Text>
      ) : null}
    </View>
  )
}
