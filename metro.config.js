// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config')
const path = require('path')

const config = getDefaultConfig(__dirname)

// B57.64 — pocket-shots' web export only (POCKET_SHOTS=1, set by scripts/pocket-shots.mjs): the keychain is the sample
// session, so the shots open signed in. The shim refuses to load against any BFF but the shots' own.
if (process.env.POCKET_SHOTS === '1') {
  const shim = path.join(__dirname, 'scripts/pocket/secure-store.js')
  // B57.67: and the approval key, which signs only in a check that holds one (`phoneKey`).
  const keys = path.join(__dirname, 'scripts/pocket/talyvor-keys.js')
  // B68.30: and a person's chat, whose encryption runs only in the phone's own module, as sample lines.
  const personChat = path.join(__dirname, 'scripts/pocket/person-chat.js')
  // B68.43: and a group, whose encryption runs only in the phone's own module, as sample lines.
  const groupChat = path.join(__dirname, 'scripts/pocket/group-chat.js')
  // B68.32: and my code, which only the phone's own module signs, as a sample code.
  const chatCode = path.join(__dirname, 'scripts/pocket/chat-code.js')
  // B68.52: and a call, whose media and encryption run only in the phone's own modules, and the chat device it rings from.
  // B68.53: and its screen sharing (LiveKit's WebRTC module).
  const call = path.join(__dirname, 'scripts/pocket/call.js')
  const chatDevice = path.join(__dirname, 'scripts/pocket/chat-device.js')
  const next = config.resolver.resolveRequest
  config.resolver.resolveRequest = (context, name, platform) =>
    platform === 'web' && name === 'expo-secure-store'
      ? { type: 'sourceFile', filePath: shim }
      : platform === 'web' && name.endsWith('/modules/talyvor-keys')
        ? { type: 'sourceFile', filePath: keys }
        : platform === 'web' && /(^@|\.)\/person-chat$/.test(name)
          ? { type: 'sourceFile', filePath: personChat }
          : platform === 'web' && /(^@|\.)\/group-chat$/.test(name)
            ? { type: 'sourceFile', filePath: groupChat }
            : platform === 'web' && /(^@|\.)\/chat-code$/.test(name)
              ? { type: 'sourceFile', filePath: chatCode }
              : platform === 'web' && (/(^@|\.)\/call-encryption$/.test(name) || name === 'livekit-client' || name === '@livekit/react-native' || name === '@livekit/react-native-webrtc')
                ? { type: 'sourceFile', filePath: call }
                : platform === 'web' && /(^@|\.)\/chat-device$/.test(name)
                  ? { type: 'sourceFile', filePath: chatDevice }
                  : (next ?? context.resolveRequest)(context, name, platform)
}

module.exports = config
