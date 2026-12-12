import { refusalText } from '@talyvor/bff-client'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { useCallback, useEffect, useState } from 'react'
import { Platform, View } from 'react-native'

import {
  AddFromAnotherPhone,
  addCodeText,
  approveNewPhone,
  readAddCode,
  removeChatDevice,
  restoreChats,
  thisChatDevice,
  turnOnBackup,
  turnOnChatDevice,
  waitToBeAdded,
  type AddCode,
} from '@/chat-device'
import { QrCode } from '@/components/agent-wallet'
import { Back, Body, Button, Card, Eyebrow, Field, Headline, LoadState, Note, Row, Screen, useLoad } from '@/components/ui'
import { biometricName } from '@/keys'
import { useSession } from '@/session'

// B68.29 — You, Your devices (design/talyvor-chat, You's Security row: "Passcode, Face ID, your devices"): every phone the
// person chats on, with Remove; adding a phone; and the backup of their chats under a recovery code.
//
// Adding a phone: the new phone shows a code, a phone the person already chats on scans it and approves with Face ID,
// and that phone's chat key signs the new phone's key for Lens (B68.21). Nothing else can add one. The backup is sealed
// on the phone under a recovery code the person writes down once (modules/talyvor-mls, Op.sealBackup); Lens keeps only
// the sealed bytes (B68.25). Restoring needs this phone approved first and that code.

const when = (iso: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')

const problemOf = (err: unknown) => (err instanceof Error && !('status' in err) ? err.message : refusalText(err))

export default function Devices() {
  const { client } = useSession()
  const load = useCallback(async () => {
    const [list, mine] = await Promise.all([client.chatDevices(), thisChatDevice()])
    return { live: list.filter((d) => !d.revoked_at), mine }
  }, [client])
  const { data, error, loading, reload } = useLoad(load)
  const [code, setCode] = useState<AddCode | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanned, setScanned] = useState<AddCode | null>(null)
  const [recovery, setRecovery] = useState('')
  const [typed, setTyped] = useState('')
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [permission, askPermission] = useCameraPermissions()

  const act = async (work: () => Promise<string | void>) => {
    setBusy(true)
    setProblem('')
    setSaid('')
    try {
      const line = await work()
      if (line) setSaid(line)
    } catch (err) {
      setProblem(problemOf(err))
    } finally {
      setBusy(false)
      reload()
    }
  }

  // The new phone waits for the phone that scans its code, then is on.
  useEffect(() => {
    if (!code) return
    let live = true
    waitToBeAdded(client, code, () => live).then(
      (id) => {
        if (!live) return
        setCode(null)
        if (id) setSaid('This phone is linked to your chats.')
        reload()
      },
      (err) => live && setProblem(problemOf(err)),
    )
    return () => {
      live = false
    }
  }, [client, code, reload])

  const turnOn = () =>
    act(async () => {
      try {
        await turnOnChatDevice(client)
        return 'Encrypted chats are on for this phone.'
      } catch (err) {
        if (!(err instanceof AddFromAnotherPhone)) throw err
        setCode(err.code)
      }
    })

  const scan = async () => {
    setProblem('')
    // The camera is asked for only here, when the person presses Add a phone.
    if (!permission?.granted && !(await askPermission()).granted) {
      setProblem('Talyvor needs the camera to scan the other phone’s code. Turn it on in Settings.')
      return
    }
    setScanning(true)
  }

  const mine = data?.mine ?? null
  const on = !!mine && !!data?.live.some((d) => d.id === mine)

  return (
    <Screen onRefresh={reload} refreshing={loading && !!data}>
      <Back home="/settings" />
      <Headline>Your devices</Headline>
      <LoadState loading={loading && !data} error={error} />
      {said ? <Note icon="check">{said}</Note> : null}
      {problem ? (
        <Note icon="x" tone="warn" testID="devices-problem">
          {problem}
        </Note>
      ) : null}

      {data ? (
        <>
          <Eyebrow>Phones you chat on</Eyebrow>
          <Card>
            {data.live.length === 0 ? <Body muted>No phone yet.</Body> : null}
            {data.live.map((d, i) => (
              <Row
                key={d.id}
                first={i === 0}
                title={d.name}
                sub={d.id === mine ? 'This phone' : `Added ${when(d.added_at)}`}
                right={<Button small label="Remove" disabled={busy} accessibilityLabel={`Remove ${d.name}`} onPress={() => act(async () => {
                  await removeChatDevice(client, d.id)
                  return `Removed: ${d.name}. It can no longer read or send your chats.`
                })} />}
              />
            ))}
          </Card>

          {!on && !code ? (
            <Card>
              <Body>Turn on encrypted chats on this phone. If you already chat on another phone, it approves this one.</Body>
              <Button primary label="Turn on" disabled={busy} onPress={turnOn} />
            </Card>
          ) : null}

          {code ? (
            <Card white testID="add-code">
              <Body>Scan this with a phone you already chat on</Body>
              <QrCode text={addCodeText(code)} label="This phone’s code" />
              <Body muted>On that phone: You, Your devices, Add a phone. Then say yes with {biometricName}.</Body>
              <Button label="Not now" onPress={() => setCode(null)} />
            </Card>
          ) : null}

          {on && !scanning && !scanned ? <Button label="Add a phone" icon="scan" disabled={busy} onPress={scan} /> : null}

          {scanning && Platform.OS !== 'web' ? (
            <View style={{ height: 320, borderRadius: 16, overflow: 'hidden' }}>
              <CameraView
                style={{ flex: 1 }}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={({ data: text }) => {
                  const found = readAddCode(text)
                  setScanning(false)
                  if (found) setScanned(found)
                  else setProblem('That isn’t a Talyvor phone’s code. Nothing changed.')
                }}
              />
            </View>
          ) : null}
          {scanning ? <Button label="Not now" onPress={() => setScanning(false)} /> : null}

          {scanned ? (
            <Card white testID="link-phone">
              <Headline>Link this phone?</Headline>
              <Row first title="Device" sub={scanned.name} />
              <Row title="It can read and send your chats" sub="They stay encrypted. Its keys stay on that phone" />
              <Row title="You can remove it here at any time" />
              <Button
                primary
                icon="faceid"
                label={`Link with ${biometricName}`}
                disabled={busy}
                onPress={() =>
                  act(async () => {
                    const added = await approveNewPhone(client, scanned)
                    setScanned(null)
                    return `Linked: ${added.name}.`
                  })
                }
              />
              <Button label="Not now" onPress={() => setScanned(null)} />
            </Card>
          ) : null}

          {on ? (
            <>
              <Eyebrow>Backup</Eyebrow>
              <Card>
                <Body>Your chats, sealed on this phone. Only you can open it: its key comes from your recovery code.</Body>
                {recovery ? (
                  <View testID="recovery-code" style={{ gap: 8 }}>
                    <Body>Write this down. It is shown once, and Talyvor never has it.</Body>
                    <Headline>{recovery}</Headline>
                    <Button label="I wrote it down" onPress={() => setRecovery('')} />
                  </View>
                ) : (
                  <Button
                    label="Turn on backup"
                    disabled={busy}
                    onPress={() =>
                      act(async () => {
                        setRecovery(await turnOnBackup(client))
                        return 'Backed up.'
                      })
                    }
                  />
                )}
                <Field label="Recovery code" value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} />
                <Button
                  label="Restore from backup"
                  disabled={busy || !typed}
                  onPress={() =>
                    act(async () => {
                      await restoreChats(client, typed)
                      setTyped('')
                      return 'Restored from your backup.'
                    })
                  }
                />
              </Card>
            </>
          ) : null}
        </>
      ) : null}
    </Screen>
  )
}
