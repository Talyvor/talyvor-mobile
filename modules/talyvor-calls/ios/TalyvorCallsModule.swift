import ExpoModulesCore

// B68.51 — the app's side of CallRinger: the events of the iPhone's call screen, its VoIP token, and naming and ending
// a call. Everything runs on the main queue, where CallKit and PushKit call CallRinger.
public final class TalyvorCallsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TalyvorCalls")

    Events("onCallEvent")

    OnStartObserving {
      CallRinger.shared.onEvent = { [weak self] in self?.sendEvent("onCallEvent", [:]) }
    }

    OnStopObserving {
      CallRinger.shared.onEvent = nil
    }

    AsyncFunction("takeCallEvents") { () -> [[String: String]] in
      CallRinger.shared.takeEvents()
    }.runOnQueue(.main)

    AsyncFunction("voipToken") { () -> String? in
      CallRinger.shared.voipToken
    }.runOnQueue(.main)

    AsyncFunction("nameCall") { (call: String, name: String) in
      CallRinger.shared.name(call, name)
    }.runOnQueue(.main)

    AsyncFunction("endCall") { (call: String, reason: String) in
      CallRinger.shared.end(call, reason)
    }.runOnQueue(.main)
  }
}
