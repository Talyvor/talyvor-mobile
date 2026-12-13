import CallKit
import Foundation
import PushKit

// B68.51 — incoming calls on the iPhone's own call screen. Lens rings a call with a VoIP push holding "call" and the
// call's id and nothing else (Lens B68.49). Apple stops VoIP pushes to an app that doesn't report each one to CallKit,
// so every push is reported as an incoming call at once, before anything in it is read: one that isn't a call this
// phone can ring is reported and ended straight away. The call rings as "Talyvor"; the app names it from the phone's own
// chats (nameCall) and never from the push. Calls show in the phone's recent calls as Talyvor.

/// The name a call rings with until the app names it.
private let talyvor = "Talyvor"
/// Lens's join window: after it the call can't be answered, so it ends here even if the app never ran.
private let ringOut: TimeInterval = 60

final class CallRinger: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
  static let shared = CallRinger()

  private let provider: CXProvider
  private var registry: PKPushRegistry?
  private(set) var voipToken: String?
  /// Talyvor's call id for each call on the call screen, by CallKit's id.
  private var calls: [UUID: String] = [:]
  private var answered: Set<UUID> = []
  private var events: [[String: String]] = []
  /// Told when there are events to take; set while the app listens.
  var onEvent: (() -> Void)?

  override init() {
    let config = CXProviderConfiguration()
    config.supportsVideo = true
    config.maximumCallGroups = 1
    config.maximumCallsPerCallGroup = 1
    config.supportedHandleTypes = [.generic]
    config.includesCallsInRecents = true
    provider = CXProvider(configuration: config)
    super.init()
    provider.setDelegate(self, queue: nil)
  }

  /// Asks PushKit for VoIP pushes. Called as the app launches, so a push that launched it is delivered.
  func start() {
    guard registry == nil else { return }
    let r = PKPushRegistry(queue: .main)
    r.delegate = self
    r.desiredPushTypes = [.voIP]
    registry = r
  }

  /// Every event since the last take, oldest first.
  func takeEvents() -> [[String: String]] {
    defer { events.removeAll() }
    return events
  }

  func name(_ call: String, _ name: String) {
    guard let id = uuid(call) else { return }
    let update = CXCallUpdate()
    update.localizedCallerName = name
    provider.reportCall(with: id, updated: update)
  }

  /// Ends a call the app ended: rung out unanswered ("missed"), or ended elsewhere.
  func end(_ call: String, _ reason: String) {
    guard let id = uuid(call) else { return }
    forget(id)
    provider.reportCall(with: id, endedAt: Date(), reason: reason == "missed" ? .unanswered : .remoteEnded)
  }

  // MARK: PushKit

  func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    voipToken = credentials.token.map { String(format: "%02x", $0) }.joined()
    emit(["type": "token"])
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    voipToken = nil
    emit(["type": "token"])
  }

  func pushRegistry(
    _ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType,
    completion: @escaping () -> Void
  ) {
    let id = UUID()
    provider.reportNewIncomingCall(with: id, update: Self.ringing()) { error in
      DispatchQueue.main.async {
        defer { completion() }
        if error != nil { return }
        guard let call = Self.callId(payload.dictionaryPayload), !self.calls.values.contains(call) else {
          self.provider.reportCall(with: id, endedAt: Date(), reason: .failed)
          return
        }
        self.calls[id] = call
        self.emit(["type": "ring", "call": call])
        DispatchQueue.main.asyncAfter(deadline: .now() + ringOut) {
          guard self.calls[id] == call, !self.answered.contains(id) else { return }
          self.forget(id)
          self.provider.reportCall(with: id, endedAt: Date(), reason: .unanswered)
          self.emit(["type": "end", "call": call, "reason": "missed"])
        }
      }
    }
  }

  /// What a call rings with before the app names it: "Talyvor", voice or video, nothing taken from the push.
  static func ringing() -> CXCallUpdate {
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: talyvor)
    update.localizedCallerName = talyvor
    update.hasVideo = false
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    return update
  }

  /// The push's call id, when it is a call's ring: {"type": "call", "call_id": an id of letters, digits, - and _}.
  static func callId(_ payload: [AnyHashable: Any]) -> String? {
    guard payload["type"] as? String == "call", let call = payload["call_id"] as? String, (1...128).contains(call.count),
      call.unicodeScalars.allSatisfy({ CharacterSet.alphanumerics.contains($0) && $0.isASCII || $0 == "-" || $0 == "_" })
    else { return nil }
    return call
  }

  // MARK: CallKit

  func providerDidReset(_ provider: CXProvider) {
    for (id, call) in calls {
      emit(["type": "end", "call": call, "reason": answered.contains(id) ? "ended" : "failed"])
    }
    calls.removeAll()
    answered.removeAll()
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    guard let call = calls[action.callUUID] else { return action.fail() }
    answered.insert(action.callUUID)
    emit(["type": "answer", "call": call])
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    guard let call = calls[action.callUUID] else { return action.fulfill() }
    let reason = answered.contains(action.callUUID) ? "ended" : "declined"
    forget(action.callUUID)
    emit(["type": "end", "call": call, "reason": reason])
    action.fulfill()
  }

  // MARK: -

  private func uuid(_ call: String) -> UUID? {
    calls.first(where: { $0.value == call })?.key
  }

  private func forget(_ id: UUID) {
    calls[id] = nil
    answered.remove(id)
  }

  private func emit(_ event: [String: String]) {
    events.append(event)
    onEvent?()
  }
}
