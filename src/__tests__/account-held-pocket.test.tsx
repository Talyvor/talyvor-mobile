import { render, screen } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

import { AccountHeldNotice } from '../components/account-held'
import { Button } from '../components/ui'
import { WalletButtons } from '../components/wallet-actions'
import { palettes } from '../theme'

// B57.251 — the held-for-review line and the money buttons it greys out, drawn in Pocket. The reference has no held
// state, so the line is drawn as the reference draws a note that tells rather than asks (.note2: cloud, 14 round, 12 by
// 14, 13.5 in ink-2, a small mark), and a greyed button as it draws one that cannot act (.btn[disabled]: .45, no shadow).

jest.mock('expo-router', () => ({ Link: ({ children }: { children: unknown }) => children }))

const SENTENCE = 'We’re checking a few details on your account. We’ll be in touch.'
const light = palettes.light
const style = (n: { props: { style?: unknown } }) => StyleSheet.flatten(n.props.style as never) ?? {}

test('the held line is drawn as Pocket’s .note2', async () => {
  await render(<AccountHeldNotice held={SENTENCE} />)
  const box = style(screen.getByTestId('account-held'))
  expect(box).toMatchObject({ backgroundColor: light.cloud, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14, gap: 10, alignItems: 'flex-start' })
  expect(style(screen.getByText(SENTENCE))).toMatchObject({ fontSize: 13.5, lineHeight: 19, color: light.ink2 })
})

test('a button the held account greys out looks as Pocket’s .btn[disabled] does: .45 and no shadow', async () => {
  await render(<Button primary label="Approve with Face ID" disabled hint={SENTENCE} onPress={() => {}} />)
  const approve = style(screen.getByRole('button', { name: 'Approve with Face ID' }))
  expect(approve.opacity).toBe(0.45)
  expect(approve.boxShadow).toBeUndefined()
})

test('Wallets’ round actions, greyed out while held, are .45 with no ring', async () => {
  await render(<WalletButtons shows={{ bankTransfers: true, convert: true, instantTransfer: false } as never} held={SENTENCE} onPress={() => {}} />)
  for (const name of ['Add money', 'Pay', 'Withdraw', 'Convert']) {
    const round = screen.getByLabelText(name)
    expect(style(round).opacity).toBe(0.45)
  }
  expect(JSON.stringify(screen.toJSON())).not.toMatch(/inset/)
})
