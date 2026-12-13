import 'expo-router/entry'

import { AppRegistry } from 'react-native'

import { callRingTask } from './src/call-ring'

// B68.51 — on Android an incoming call wakes the app with no screen open (modules/talyvor-calls' CallRingTaskService),
// and the task it runs is known from the moment the app's code loads.
AppRegistry.registerHeadlessTask('TalyvorCallRing', () => callRingTask)
