// B68.32 — my code and the scanner in pocket-shots' web export (metro.config.js swaps it in for src/chat-code.ts): a
// code is signed only by the phone's own chat module, which the web has not, so the shots draw a sample code for the
// person the shots' BFF names. Only against the shots BFF.
if (process.env.EXPO_PUBLIC_BFF_URL !== 'https://bff.pocket-shots.invalid') throw new Error('the pocket-shots chat code loads only against the shots BFF')

const sample = (n, seed) => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  let s = ''
  for (let i = 0; i < n; i++) s += A[(i * 37 + seed) % 64]
  return s
}

export const mismatchText = (name) => `This code doesn’t match the keys Talyvor has for ${name}. Nothing was sent. Check with them in person before you chat.`
export const chatsOn = async () => true
export const personCodeText = (c) => `talyvor-chat-code-v1:${c.handle}:${c.fingerprint}:${c.signature}`
export const readPersonCode = () => null
export const myCode = async (client) => {
  const me = await client.chatMe()
  return { me, text: personCodeText({ handle: me.handle, fingerprint: sample(43, 7), signature: sample(86, 11) }) }
}
export const scanPersonCode = async () => ({ kind: 'nobody' })
export const keepCode = async () => undefined
export const checkKeptCode = async () => null
export const keysChecked = async () => false
