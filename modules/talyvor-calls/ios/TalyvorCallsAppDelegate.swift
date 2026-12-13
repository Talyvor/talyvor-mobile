import ExpoModulesCore

// B68.51 — PushKit is asked for VoIP pushes as the app launches, so a call's push that launched the app in the
// background is delivered and reported to CallKit before anything else runs.
public final class TalyvorCallsAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    CallRinger.shared.start()
    return true
  }
}
