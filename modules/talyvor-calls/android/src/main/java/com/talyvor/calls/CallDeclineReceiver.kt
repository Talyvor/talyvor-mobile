package com.talyvor.calls

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

// B68.51 — Decline on the incoming call: it stops ringing here and ends for the caller (call-ring.ts tells Lens).
class CallDeclineReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    intent.getStringExtra(CallRinger.EXTRA_CALL)?.let { CallRinger.hangUp(context, it) }
  }
}
