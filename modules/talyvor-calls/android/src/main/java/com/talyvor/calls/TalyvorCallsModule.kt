package com.talyvor.calls

import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// B68.51 — the app's side of CallRinger: the events of the phone's call screen, and naming and ending a call. Android
// has no VoIP token: its calls ring on the phone's push token (call-ring.ts gives it to Lens).
class TalyvorCallsModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("TalyvorCalls")

    Events("onCallEvent")

    OnStartObserving {
      CallRinger.onEvent = { sendEvent("onCallEvent") }
    }

    OnStopObserving {
      CallRinger.onEvent = null
    }

    AsyncFunction("takeCallEvents") {
      CallRinger.takeEvents()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("voipToken") {
      null as String?
    }

    AsyncFunction("nameCall") { call: String, name: String ->
      CallRinger.name(context, call, name)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("endCall") { call: String, reason: String ->
      CallRinger.end(context, call, reason)
    }.runOnQueue(Queues.MAIN)
  }
}
