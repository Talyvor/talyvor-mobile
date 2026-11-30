import { BffError, createBffClient, type DoorSession } from '@talyvor/bff-client'
import { Image } from 'expo-image'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'

import { FieldError } from '@/components/country-field'
import { Icon } from '@/components/icon'
import { MoneyLabel, useMoneyLabels } from '@/components/money-label'
import { PasscodePad } from '@/components/passcode-pad'
import { Body, Button, Headline, Note, Screen } from '@/components/ui'
import { config } from '@/config'
import { DOOR_WORDS, doorRefusal, waitLeft } from '@/door-words'
import { faceIDAnswer } from '@/keys'
import { useSession } from '@/session'
import { holdSignup } from '@/signup-held'
import { fonts, useTheme } from '@/theme'

// B61.27 — the front door on the phone, as the web's (suite B61.25 and B61.26): the phone number, the texted code
// (filled from the text where the phone offers it), then the passcode for a known number, or a new one chosen twice for
// a new number, which goes on to sign-up's steps. Nothing says whether a number has an account until the code is right.
// B57.185 — drawn as Pocket Live's `su0` to `su2`: the country beside the number in one row, the code's six dots with
// the Sandbox code in a note, and the passcode's dots under the words with the number pad at the foot. The code is
// still typed with the phone's own keyboard under the dots, so the phone can fill it from the text.
// B61.109 — `forgot`: the lock's "Forgot your passcode?" with Face ID on. The number and its texted code, then Face ID
// (the sign-in key's answer to the lock's challenge), then a new passcode typed twice, set by the BFF (suite B61.108)
// and then opening the lock. The number's steps go without the locked session, which the BFF answers 423 to.
// B57.207 — the forgot path's Face ID step drawn as Pocket Live's `su6`: the Face ID mark in its circle over the words,
// and Face ID's button at the foot. The top bar is DoorTop, which Settings' Change passcode draws too.
// B61.161 — the web's B61.160: the door opens on two choices. Log in is the number, its code and the passcode, as before.
// Sign up asks the person's full name and email first, then the number, its code and a passcode chosen twice, then the
// email's code (mailed, or in Sandbox on the screen) on the sign-up session's token; only a right code opens that session
// on the phone and goes on to sign-up's steps, which start with the name. No password anywhere.
// B57.254 — the web's B57.252: Sign up's six steps carry P1's step bar under the top ("Step n of 6", a bar a step,
// tangerine once reached), and the other way in sits under the main button as P1's "Sign in instead": "Log in instead"
// on Sign up's first question, "Sign up instead" on Log in's phone number.

type Stage = 'door' | 'name' | 'email' | 'phone' | 'code' | 'emailCode' | 'face' | 'enter' | 'choose' | 'again'

const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())

function SandboxLabel() {
  const labels = useMoneyLabels()
  return <MoneyLabel capability={Object.keys(labels ?? {})} />
}

/** B57.254 — Sign up's steps at the door, in order; "Type it again" is the passcode's step still. */
const SIGNUP_DOOR_STEPS = ['name', 'email', 'phone', 'code', 'choose', 'emailCode'] as const

/** P1's step bar as Pocket Live's .steps: a bar a step across the width (5 high, tangerine once reached, the tint ahead),
 * then the web's "Step n of 6". */
function DoorSteps({ at }: { at: number }) {
  const { c } = useTheme()
  const of = SIGNUP_DOOR_STEPS.length
  return (
    <View testID="door-steps" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 6, marginBottom: 4 }}>
      <View style={{ flex: 1, flexDirection: 'row', gap: 5 }}>
        {SIGNUP_DOOR_STEPS.map((s, i) => (
          <View key={s} testID={i < at ? 'step-bar-reached' : 'step-bar-ahead'} style={{ flex: 1, height: 5, borderRadius: 999, backgroundColor: i < at ? c.tangerine : c.tint }} />
        ))}
      </View>
      <Text style={{ fontFamily: fonts.uiMedium, fontSize: 13, color: c.ink2 }}>{DOOR_WORDS.stepOf(at, of)}</Text>
    </View>
  )
}

export function DoorTop({ onBack }: { onBack?: () => void }) {
  const { c, dark } = useTheme()
  return (
    <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      {onBack ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={{ width: 48, height: 48, marginLeft: -14, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ transform: [{ scaleX: -1 }] }}>
            <Icon name="chev" color={c.ink} />
          </View>
        </Pressable>
      ) : (
        <Image
          source={dark ? require('../../assets/logo/talyvor-logo-small-on-dark-480.png') : require('../../assets/logo/talyvor-logo-small-on-light-480.png')}
          style={{ width: 132, height: 42 }}
          contentFit="contain"
          accessibilityLabel="Talyvor"
        />
      )}
      <View>
        <SandboxLabel />
      </View>
    </View>
  )
}

export function Door({ forgot }: { forgot?: { back: () => void } } = {}) {
  const { client: session, signInWithDoor, unlock } = useSession()
  const signedOut = useMemo(() => createBffClient(config.bffUrl, () => null), [])
  const client = forgot ? signedOut : session
  const { c } = useTheme()
  const [stage, setStage] = useState<Stage>(forgot ? 'phone' : 'door')
  // B61.161 — Sign up's answers, and the sign-up session the passcode opened, held here until the email's code is right.
  const [way, setWay] = useState<'signup' | 'login'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [joined, setJoined] = useState<{ session: DoorSession; passcode: string } | null>(null)
  const [emailTo, setEmailTo] = useState('')
  const [emailCode, setEmailCode] = useState('')
  const [emailSandbox, setEmailSandbox] = useState('')
  const [dial, setDial] = useState('+44')
  const [number, setNumber] = useState('')
  const [code, setCode] = useState('')
  const [sandboxCode, setSandboxCode] = useState('')
  const [check, setCheck] = useState('')
  const [chosen, setChosen] = useState('')
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [round, setRound] = useState(0)
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof faceIDAnswer>> | null>(null)

  // Pocket Live's .input: 46 high, round 14, a 1.5 control edge on the page.
  const input = { height: 46, borderRadius: 14, borderWidth: 1.5, borderColor: c.control, backgroundColor: c.page }
  const inputText = { fontFamily: fonts.ui, fontSize: 15, color: c.ink }
  const phone = `${dial.trim()}${number.replace(/[^\d]/g, '')}`
  const go = (s: Stage) => {
    setSaid('')
    setStage(s)
  }
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setSaid('')
    try {
      await work()
    } catch (err) {
      setSaid(doorRefusal(err))
      const left = waitLeft(err)
      if (left) {
        setWaiting(true)
        setTimeout(() => setWaiting(false), left)
      }
      setRound((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }

  const start = () =>
    run(async () => {
      const s = await client.phoneStart(phone)
      setSandboxCode(s.sandbox ? (s.sandbox_code ?? '') : '')
      setCode('')
      go('code')
    })

  // B61.161 — the email's code, asked for on the sign-up session's own token: the phone holds no session until it is right.
  const joinedClient = (s: DoorSession) => createBffClient(config.bffUrl, () => s.token)
  const mailCode = async (s: DoorSession) => {
    go('emailCode')
    setEmailTo(email.trim())
    setEmailSandbox('')
    setEmailCode('')
    const sent = await joinedClient(s).signupEmailCode(email.trim())
    setEmailTo(sent.email)
    setEmailSandbox(sent.sandbox ? (sent.sandbox_code ?? '') : '')
  }
  const sendEmailCode = (s: DoorSession) => run(() => mailCode(s))

  const typedEmailCode = (v: string) => {
    const digits = v.replace(/\D/g, '').slice(0, 6)
    setEmailCode(digits)
    if (digits.length === 6 && joined)
      void run(async () => {
        try {
          await joinedClient(joined.session).signupEmailCheck(emailTo, digits)
        } catch (err) {
          setEmailCode('')
          throw err
        }
        holdSignup({ name: name.trim(), email: emailTo, phone })
        await signInWithDoor(joined.session, joined.passcode)
        router.replace('/sign-up')
      })
  }

  const typedCode = (v: string) => {
    const digits = v.replace(/\D/g, '').slice(0, 6)
    setCode(digits)
    if (digits.length === 6)
      void run(async () => {
        const f = await client.phoneFinish(phone, digits)
        setCheck(f.check)
        if (!forgot) return go(f.has_person ? 'enter' : 'choose')
        go('face')
        await face()
      })
  }

  // Face ID that does not pass says nothing: the step stays, with Face ID to try again.
  const face = async () => {
    setSaid('')
    try {
      setAnswer(await faceIDAnswer(session))
    } catch (err) {
      if (err instanceof BffError) throw err
      return
    }
    go('choose')
  }

  const replace = async (passcode: string) => {
    if (!answer) return go('face')
    try {
      await session.passcodeReplace(check, passcode, answer)
    } catch (err) {
      // A refusal asks for Face ID again, over a new challenge; a passcode too easy to guess is chosen again.
      setChosen('')
      setAnswer(null)
      setStage(err instanceof BffError && err.code === 'weak_passcode' ? 'choose' : 'face')
      throw err
    }
    await unlock(passcode)
  }

  const enter = (passcode: string) =>
    run(async () => {
      await signInWithDoor(await client.phoneSignIn(check, passcode))
    })

  const again = (passcode: string) =>
    run(async () => {
      if (passcode !== chosen) {
        setChosen('')
        go('choose')
        setSaid(DOOR_WORDS.again.differ)
        return
      }
      if (forgot) return replace(passcode)
      try {
        const s = await client.phoneJoin(check, passcode)
        if (way === 'signup') {
          // A code that fails to send is said on the email's step, with Send again.
          setJoined({ session: s, passcode })
          return await mailCode(s)
        }
        await signInWithDoor(s, passcode)
      } catch (err) {
        // A passcode Lens finds too easy to guess is chosen again; its words say why.
        if (err instanceof BffError && err.code === 'weak_passcode') {
          setChosen('')
          setStage('choose')
        }
        throw err
      }
      router.replace('/sign-up')
    })

  const error = said ? <FieldError>{said}</FieldError> : null
  const backTo: Partial<Record<Stage, Stage>> = { name: 'door', email: 'name', emailCode: 'email', again: 'choose', phone: way === 'signup' ? 'email' : 'door' }
  const back = busy ? undefined : stage === 'door' || (stage === 'phone' && forgot) ? forgot?.back : () => go(backTo[stage] ?? 'phone')
  // Where Sign up is in its steps, for the step bar; nothing on the door, Log in or Forgot your passcode.
  const signupAt = SIGNUP_DOOR_STEPS.indexOf((stage === 'again' ? 'choose' : stage) as (typeof SIGNUP_DOOR_STEPS)[number]) + 1
  const steps = way === 'signup' && !forgot && signupAt > 0 ? <DoorSteps at={signupAt} /> : null
  // The other way in, as P1's second choice under the main button.
  const otherWay = (to: 'signup' | 'login') => (
    <Button
      variant="ghost"
      label={to === 'login' ? DOOR_WORDS.logInInstead : DOOR_WORDS.signUpInstead}
      disabled={busy}
      onPress={() => {
        setWay(to)
        go(to === 'login' ? 'phone' : 'name')
      }}
    />
  )

  // The six dots over the phone's own keyboard, which can fill a texted code in.
  const codeDots = (value: string, label: string, onChange: (v: string) => void, texted: boolean) => (
    <View style={{ height: 46, marginTop: 4, justifyContent: 'center' }}>
      <View testID="code-dots" style={{ flexDirection: 'row', gap: 14, justifyContent: 'center' }}>
        {Array.from({ length: 6 }, (_, i) => (
          <View
            key={i}
            style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: i < value.length ? c.ink : 'transparent', borderWidth: i < value.length ? 0 : 1.5, borderColor: c.control }}
          />
        ))}
      </View>
      {/* The phone's own keyboard types the code under the dots, so the phone can offer it from the text. */}
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        editable={!busy}
        autoFocus
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        {...(texted ? { autoComplete: 'sms-otp' as const } : {})}
        maxLength={6}
        caretHidden
        style={[StyleSheet.absoluteFill, { opacity: 0.01, color: 'transparent' }]}
      />
    </View>
  )

  if (stage === 'door')
    return (
      <Screen
        footer={
          <>
            <Button
              primary
              label={DOOR_WORDS.door.signUp}
              onPress={() => {
                setWay('signup')
                go('name')
              }}
            />
            <Button
              label={DOOR_WORDS.door.logIn}
              onPress={() => {
                setWay('login')
                go('phone')
              }}
            />
          </>
        }>
        <DoorTop />
        <Headline>{DOOR_WORDS.door.title}</Headline>
        <Body muted>{DOOR_WORDS.door.line}</Body>
      </Screen>
    )

  if (stage === 'name' || stage === 'email') {
    const asking = stage === 'name'
    const words = asking ? DOOR_WORDS.name : DOOR_WORDS.email
    const ready = asking ? name.trim() !== '' : looksLikeEmail(email)
    // Once the sign-up session is open, a changed email gets its code straight away.
    const next = () => (asking ? go('email') : joined ? void sendEmailCode(joined.session) : go('phone'))
    return (
      <Screen
        footer={
          <>
            {error}
            <Button primary label={DOOR_WORDS.phone.go} disabled={busy || !ready} onPress={next} />
            {asking ? otherWay('login') : null}
          </>
        }>
        <DoorTop onBack={back} />
        {steps}
        <Headline>{words.title}</Headline>
        <Body muted>{words.line}</Body>
        <TextInput
          accessibilityLabel={words.field}
          placeholder={words.field}
          placeholderTextColor={c.ink3}
          value={asking ? name : email}
          onChangeText={asking ? setName : setEmail}
          autoFocus
          {...(asking
            ? { autoComplete: 'name' as const, textContentType: 'name' as const, autoCapitalize: 'words' as const, maxLength: 200 }
            : { autoComplete: 'email' as const, textContentType: 'emailAddress' as const, keyboardType: 'email-address' as const, autoCapitalize: 'none' as const, autoCorrect: false, maxLength: 254 })}
          style={[input, inputText, { marginTop: 4, paddingHorizontal: 14 }]}
        />
      </Screen>
    )
  }

  if (stage === 'emailCode')
    return (
      <Screen
        footer={
          <>
            {error}
            <Button label={DOOR_WORDS.emailCode.again} disabled={busy || !joined} onPress={() => joined && void sendEmailCode(joined.session)} />
          </>
        }>
        <DoorTop onBack={back} />
        {steps}
        <Headline>{DOOR_WORDS.emailCode.title}</Headline>
        <Body muted>{DOOR_WORDS.emailCode.sentTo(emailTo)}</Body>
        {codeDots(emailCode, DOOR_WORDS.emailCode.field, typedEmailCode, false)}
        {emailSandbox ? <Note icon="help">{DOOR_WORDS.emailCode.sandbox(emailSandbox)}</Note> : null}
      </Screen>
    )

  if (stage === 'phone')
    return (
      <Screen
        footer={
          <>
            {error}
            <Button primary label={DOOR_WORDS.phone.go} disabled={busy || number.replace(/\D/g, '').length < 6} onPress={() => void start()} />
            {way === 'login' && !forgot ? otherWay('signup') : null}
          </>
        }>
        <DoorTop onBack={back} />
        {steps}
        <Headline>{DOOR_WORDS.phone.title}</Headline>
        <Body muted>{DOOR_WORDS.phone.line}</Body>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
          <View style={[input, { width: 96, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12 }]}>
            <Icon name="globe" size={16} color={c.ink2} />
            <TextInput
              accessibilityLabel={DOOR_WORDS.phone.code}
              value={dial}
              onChangeText={setDial}
              keyboardType="phone-pad"
              maxLength={5}
              autoComplete="tel-country-code"
              style={[inputText, { flex: 1, minWidth: 0 }]}
            />
          </View>
          <TextInput
            accessibilityLabel={DOOR_WORDS.phone.number}
            value={number}
            onChangeText={setNumber}
            keyboardType="phone-pad"
            autoComplete="tel-national"
            textContentType="telephoneNumber"
            placeholder="7700 900456"
            placeholderTextColor={c.ink3}
            maxLength={20}
            style={[input, inputText, { flex: 1, paddingHorizontal: 14 }]}
          />
        </View>
      </Screen>
    )

  if (stage === 'code')
    return (
      <Screen footer={error}>
        <DoorTop onBack={back} />
        {steps}
        <Headline>{DOOR_WORDS.code.title}</Headline>
        <Body muted>{DOOR_WORDS.code.sentTo(`${dial} ${number.trim()}`)}</Body>
        {codeDots(code, DOOR_WORDS.code.field, typedCode, true)}
        {sandboxCode ? <Note icon="help">{DOOR_WORDS.code.sandbox(sandboxCode)}</Note> : null}
      </Screen>
    )

  if (stage === 'face')
    return (
      <Screen footer={<>{error}<Button primary icon="faceid" label={DOOR_WORDS.lock.faceID} disabled={busy} onPress={() => void run(face)} /></>}>
        <DoorTop onBack={back} />
        <View style={{ alignItems: 'center', gap: 10, paddingTop: 40 }}>
          <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: c.cloud2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="faceid" size={48} color={c.ink} />
          </View>
          <Headline>{DOOR_WORDS.forgot.title}</Headline>
          <Text style={{ maxWidth: 300, textAlign: 'center', fontFamily: fonts.ui, fontSize: 15, lineHeight: 22, color: c.ink2 }}>{DOOR_WORDS.forgot.faceID}</Text>
        </View>
      </Screen>
    )

  const pad = (title: string, line: string | null, onDone: (p: string) => Promise<void> | void) => (
    <Screen fill>
      <DoorTop onBack={back} />
      {steps}
      <Headline>{title}</Headline>
      {line ? <Body muted>{line}</Body> : null}
      <PasscodePad spread onDone={onDone} disabled={busy || waiting} reset={`${stage}-${round}`}>
        {error}
      </PasscodePad>
    </Screen>
  )
  if (stage === 'enter') return pad(DOOR_WORDS.enter.title, null, enter)
  if (stage === 'choose')
    return pad(forgot ? DOOR_WORDS.forgot.choose : DOOR_WORDS.choose.title, DOOR_WORDS.choose.line, (p) => {
      setChosen(p)
      go('again')
    })
  return pad(DOOR_WORDS.again.title, DOOR_WORDS.again.line, again)
}
