package com.talyvor.calls

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

// B68.51 — Lens's ring for a call goes to the system's calling service (CallRinger); every other push goes on to
// expo-notifications as before.
class CallMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    if (remoteMessage.data["type"] == "call") CallRinger.ring(this, remoteMessage.data) else super.onMessageReceived(remoteMessage)
  }
}
